-- Reserva Faturada — Fase 4: fatura consolidada + elegibilidade para consolidação

CREATE TABLE IF NOT EXISTS public.financial_billed_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  establishment_id UUID NOT NULL REFERENCES public.establishments(id) ON DELETE CASCADE,
  crm_company_id UUID NOT NULL REFERENCES public.crm_companies(id) ON DELETE RESTRICT,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  accounts_receivable_id UUID REFERENCES public.accounts_receivable(id) ON DELETE SET NULL,
  document_number TEXT NOT NULL,
  issue_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  total_amount NUMERIC(12, 2) NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT financial_billed_invoices_status_check
    CHECK (status IN ('open', 'partial', 'paid', 'cancelled'))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_financial_billed_invoices_document
  ON public.financial_billed_invoices(establishment_id, document_number);

CREATE INDEX IF NOT EXISTS idx_financial_billed_invoices_company
  ON public.financial_billed_invoices(establishment_id, crm_company_id);

CREATE TABLE IF NOT EXISTS public.financial_billed_invoice_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  billed_invoice_id UUID NOT NULL REFERENCES public.financial_billed_invoices(id) ON DELETE CASCADE,
  reservation_id UUID NOT NULL REFERENCES public.reservations(id) ON DELETE RESTRICT,
  child_receivable_id UUID NOT NULL REFERENCES public.accounts_receivable(id) ON DELETE RESTRICT,
  line_amount NUMERIC(12, 2) NOT NULL,
  open_amount_at_issue NUMERIC(12, 2) NOT NULL,
  reservation_code TEXT,
  guest_name TEXT,
  checkin_date DATE,
  checkout_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (child_receivable_id)
);

CREATE INDEX IF NOT EXISTS idx_financial_billed_invoice_lines_invoice
  ON public.financial_billed_invoice_lines(billed_invoice_id);

ALTER TABLE public.financial_billed_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_billed_invoice_lines ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'financial_billed_invoices' AND policyname = 'financial_billed_invoices_auth'
  ) THEN
    CREATE POLICY financial_billed_invoices_auth ON public.financial_billed_invoices
      FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'financial_billed_invoice_lines' AND policyname = 'financial_billed_invoice_lines_auth'
  ) THEN
    CREATE POLICY financial_billed_invoice_lines_auth ON public.financial_billed_invoice_lines
      FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.financial_billed_invoices TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.financial_billed_invoice_lines TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.next_billed_invoice_document_number(p_establishment_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  v_year TEXT;
  v_seq INT;
BEGIN
  v_year := to_char(CURRENT_DATE, 'YYYY');
  SELECT COUNT(*)::int + 1 INTO v_seq
  FROM public.financial_billed_invoices
  WHERE establishment_id = p_establishment_id
    AND document_number LIKE 'FB-' || v_year || '-%';
  RETURN 'FB-' || v_year || '-' || lpad(v_seq::text, 4, '0');
END;
$$;

CREATE OR REPLACE FUNCTION public.list_company_receivables_for_consolidation(
  p_establishment_id UUID,
  p_crm_company_id UUID
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_client_id UUID;
BEGIN
  SELECT client_id INTO v_client_id
  FROM public.crm_company_billing_clients
  WHERE establishment_id = p_establishment_id AND crm_company_id = p_crm_company_id;

  RETURN COALESCE((
    SELECT jsonb_agg(row_to_json(t)::jsonb ORDER BY t.due_date, t.reservation_code)
    FROM (
      SELECT
        ar.id AS receivable_id,
        ar.reservation_id,
        ar.amount,
        ar.paid_amount,
        GREATEST(0, ROUND(ar.amount - ar.paid_amount, 2)) AS open_balance,
        ar.due_date,
        ar.status,
        r.reservation_code,
        r.checkin_date,
        r.checkout_date,
        COALESCE(r.guest_name, cg.full_name) AS guest_name
      FROM public.accounts_receivable ar
      JOIN public.reservations r ON r.id = ar.reservation_id
      LEFT JOIN public.clients cg ON cg.id = COALESCE(r.guest_id, r.client_id)
      WHERE ar.establishment_id = p_establishment_id
        AND ar.origin = 'reservation'
        AND ar.status IN ('pending', 'partial', 'overdue')
        AND COALESCE(ar.metadata ->> 'billing_scope', '') = 'company'
        AND NOT EXISTS (
          SELECT 1 FROM public.financial_billed_invoice_lines bl
          WHERE bl.child_receivable_id = ar.id
        )
        AND (v_client_id IS NULL OR ar.client_id = v_client_id)
        AND (ar.metadata ->> 'crm_company_id')::uuid = p_crm_company_id
        AND GREATEST(0, ar.amount - ar.paid_amount) > 0.02
    ) t
  ), '[]'::jsonb);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_consolidated_billed_invoice(
  p_establishment_id UUID,
  p_crm_company_id UUID,
  p_receivable_ids UUID[],
  p_issue_date DATE DEFAULT CURRENT_DATE,
  p_due_date DATE DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_actor_id UUID DEFAULT NULL
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_crm public.crm_companies%ROWTYPE;
  v_client_id UUID;
  v_doc TEXT;
  v_parent_id UUID;
  v_invoice_id UUID;
  v_total NUMERIC(12, 2) := 0;
  v_due DATE;
  v_ar public.accounts_receivable%ROWTYPE;
  v_open NUMERIC(12, 2);
  v_rid UUID;
  v_res public.reservations%ROWTYPE;
  v_guest_name TEXT;
BEGIN
  IF p_receivable_ids IS NULL OR array_length(p_receivable_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Selecione ao menos um título para consolidar';
  END IF;

  SELECT * INTO v_crm FROM public.crm_companies WHERE id = p_crm_company_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa não encontrada';
  END IF;

  SELECT client_id INTO v_client_id
  FROM public.crm_company_billing_clients
  WHERE establishment_id = p_establishment_id AND crm_company_id = p_crm_company_id;

  IF v_client_id IS NULL THEN
    RAISE EXCEPTION 'Cliente financeiro da empresa não sincronizado neste estabelecimento';
  END IF;

  v_due := COALESCE(p_due_date, p_issue_date + 30);

  FOREACH v_rid IN ARRAY p_receivable_ids LOOP
    SELECT * INTO v_ar
    FROM public.accounts_receivable
    WHERE id = v_rid
      AND establishment_id = p_establishment_id
      AND origin = 'reservation'
      AND COALESCE(metadata ->> 'billing_scope', '') = 'company'
      AND status IN ('pending', 'partial', 'overdue')
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Título % inválido ou indisponível para consolidação', v_rid;
    END IF;

    IF EXISTS (SELECT 1 FROM public.financial_billed_invoice_lines WHERE child_receivable_id = v_rid) THEN
      RAISE EXCEPTION 'Título % já consolidado em outra fatura', v_rid;
    END IF;

    IF (v_ar.metadata ->> 'crm_company_id')::uuid IS DISTINCT FROM p_crm_company_id THEN
      RAISE EXCEPTION 'Todos os títulos devem ser da mesma empresa';
    END IF;

    v_open := GREATEST(0, ROUND(v_ar.amount - v_ar.paid_amount, 2));
    IF v_open <= 0.02 THEN
      RAISE EXCEPTION 'Título % sem saldo em aberto', v_rid;
    END IF;

    v_total := v_total + v_open;
  END LOOP;

  v_total := ROUND(v_total, 2);
  v_doc := public.next_billed_invoice_document_number(p_establishment_id);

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
  )
  SELECT
    p_establishment_id,
    NULL,
    v_client_id,
    'company',
    COALESCE(cl.full_name, v_crm.trade_name, v_crm.legal_name),
    cl.document_number,
    'Fatura consolidada ' || v_doc || ' — ' || COALESCE(v_crm.trade_name, v_crm.legal_name),
    v_total,
    0,
    v_due,
    COALESCE(p_issue_date, CURRENT_DATE),
    'manual',
    'other',
    CASE WHEN v_due < CURRENT_DATE THEN 'overdue' ELSE 'pending' END,
    jsonb_build_object(
      'consolidated_billed_invoice', true,
      'crm_company_id', p_crm_company_id,
      'document_number', v_doc,
      'line_count', array_length(p_receivable_ids, 1)
    ),
    p_actor_id
  FROM public.clients cl
  WHERE cl.id = v_client_id
  RETURNING id INTO v_parent_id;

  INSERT INTO public.financial_billed_invoices (
    establishment_id,
    crm_company_id,
    client_id,
    accounts_receivable_id,
    document_number,
    issue_date,
    due_date,
    total_amount,
    notes,
    status,
    created_by
  ) VALUES (
    p_establishment_id,
    p_crm_company_id,
    v_client_id,
    v_parent_id,
    v_doc,
    COALESCE(p_issue_date, CURRENT_DATE),
    v_due,
    v_total,
    NULLIF(trim(p_notes), ''),
    'open',
    p_actor_id
  )
  RETURNING id INTO v_invoice_id;

  FOREACH v_rid IN ARRAY p_receivable_ids LOOP
    SELECT * INTO v_ar FROM public.accounts_receivable WHERE id = v_rid;
    SELECT * INTO v_res FROM public.reservations WHERE id = v_ar.reservation_id;
    SELECT full_name INTO v_guest_name FROM public.clients WHERE id = COALESCE(v_res.guest_id, v_res.client_id);

    v_open := GREATEST(0, ROUND(v_ar.amount - v_ar.paid_amount, 2));

    INSERT INTO public.financial_billed_invoice_lines (
      billed_invoice_id,
      reservation_id,
      child_receivable_id,
      line_amount,
      open_amount_at_issue,
      reservation_code,
      guest_name,
      checkin_date,
      checkout_date
    ) VALUES (
      v_invoice_id,
      v_res.id,
      v_ar.id,
      v_ar.amount,
      v_open,
      v_res.reservation_code,
      COALESCE(v_res.guest_name, v_guest_name),
      v_res.checkin_date,
      v_res.checkout_date
    );

    UPDATE public.accounts_receivable
    SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
          'billed_invoice_id', v_invoice_id,
          'billed_invoice_document', v_doc,
          'consolidated_parent_receivable_id', v_parent_id
        ),
        updated_at = NOW()
    WHERE id = v_ar.id;

    UPDATE public.reservations
    SET billing_details = COALESCE(billing_details, '{}'::jsonb) || jsonb_build_object(
          'consolidated_invoice_id', v_invoice_id,
          'consolidated_invoice_document', v_doc
        ),
        updated_at = NOW()
    WHERE id = v_res.id;
  END LOOP;

  UPDATE public.accounts_receivable
  SET metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('billed_invoice_id', v_invoice_id),
      updated_at = NOW()
  WHERE id = v_parent_id;

  RETURN jsonb_build_object(
    'billed_invoice_id', v_invoice_id,
    'accounts_receivable_id', v_parent_id,
    'document_number', v_doc,
    'total_amount', v_total,
    'due_date', v_due
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_consolidated_billed_invoice(p_invoice_id UUID)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_inv public.financial_billed_invoices%ROWTYPE;
  v_lines JSONB;
BEGIN
  SELECT * INTO v_inv FROM public.financial_billed_invoices WHERE id = p_invoice_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'reservation_id', l.reservation_id,
    'child_receivable_id', l.child_receivable_id,
    'reservation_code', l.reservation_code,
    'guest_name', l.guest_name,
    'checkin_date', l.checkin_date,
    'checkout_date', l.checkout_date,
    'line_amount', l.line_amount,
    'open_amount_at_issue', l.open_amount_at_issue
  ) ORDER BY l.checkin_date), '[]'::jsonb)
  INTO v_lines
  FROM public.financial_billed_invoice_lines l
  WHERE l.billed_invoice_id = p_invoice_id;

  RETURN jsonb_build_object(
    'invoice', to_jsonb(v_inv),
    'lines', v_lines
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_company_receivables_for_consolidation(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_consolidated_billed_invoice(UUID, UUID, UUID[], DATE, DATE, TEXT, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_consolidated_billed_invoice(UUID) TO authenticated, service_role;

COMMENT ON TABLE public.financial_billed_invoices IS 'Faturas consolidadas (várias reservas faturadas → um título AR pai).';
COMMENT ON FUNCTION public.create_consolidated_billed_invoice IS 'Cria fatura consolidada e título AR agregado; recebimentos via register_receivable_settlement no pai.';