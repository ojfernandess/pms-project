-- Reserva Faturada — Fase 1: empresas faturáveis ↔ clients + histórico AR por empresa

ALTER TABLE public.crm_companies
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN public.crm_companies.is_active IS 'Empresa ativa para novos faturamentos corporativos.';
COMMENT ON COLUMN public.crm_companies.commercial_terms IS 'JSON: payment_term_preset, payment_term_days, credit_limit, billing_email, financial_contact_name, state_registration, city, state, postal_code';

ALTER TABLE public.clients
  ADD COLUMN IF NOT EXISTS crm_company_id UUID REFERENCES public.crm_companies(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_clients_crm_company_id
  ON public.clients(crm_company_id)
  WHERE crm_company_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_establishment_crm_company
  ON public.clients(establishment_id, crm_company_id)
  WHERE crm_company_id IS NOT NULL AND establishment_id IS NOT NULL;

COMMENT ON COLUMN public.clients.crm_company_id IS 'Vínculo com empresa CRM B2B (devedor faturado neste estabelecimento).';

CREATE TABLE IF NOT EXISTS public.crm_company_billing_clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  crm_company_id UUID NOT NULL REFERENCES public.crm_companies(id) ON DELETE CASCADE,
  establishment_id UUID NOT NULL REFERENCES public.establishments(id) ON DELETE CASCADE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (crm_company_id, establishment_id)
);

CREATE INDEX IF NOT EXISTS idx_crm_company_billing_clients_est
  ON public.crm_company_billing_clients(establishment_id);
CREATE INDEX IF NOT EXISTS idx_crm_company_billing_clients_client
  ON public.crm_company_billing_clients(client_id);

ALTER TABLE public.crm_company_billing_clients ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE tablename = 'crm_company_billing_clients' AND policyname = 'crm_company_billing_clients_auth'
  ) THEN
    CREATE POLICY crm_company_billing_clients_auth ON public.crm_company_billing_clients
      FOR ALL TO authenticated USING (true) WITH CHECK (true);
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.crm_company_billing_clients TO authenticated, service_role;

-- Sincroniza (cria/atualiza) registro em clients para faturamento no estabelecimento
CREATE OR REPLACE FUNCTION public.sync_crm_company_billing_client(
  p_establishment_id UUID,
  p_crm_company_id UUID
)
RETURNS UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_est_company UUID;
  v_crm public.crm_companies%ROWTYPE;
  v_terms JSONB;
  v_client_id UUID;
  v_display_name TEXT;
  v_billing_email TEXT;
  v_financial_contact TEXT;
BEGIN
  IF p_establishment_id IS NULL OR p_crm_company_id IS NULL THEN
    RAISE EXCEPTION 'establishment_id e crm_company_id são obrigatórios';
  END IF;

  SELECT company_id INTO v_est_company
  FROM public.establishments
  WHERE id = p_establishment_id;

  IF v_est_company IS NULL THEN
    RAISE EXCEPTION 'Estabelecimento não encontrado';
  END IF;

  SELECT * INTO v_crm
  FROM public.crm_companies
  WHERE id = p_crm_company_id AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Empresa CRM não encontrada';
  END IF;

  IF v_crm.company_id IS DISTINCT FROM v_est_company THEN
    RAISE EXCEPTION 'Empresa não pertence ao tenant do estabelecimento';
  END IF;

  v_terms := COALESCE(v_crm.commercial_terms, '{}'::jsonb);
  v_billing_email := NULLIF(TRIM(COALESCE(v_terms->>'billing_email', v_crm.email, '')), '');
  v_financial_contact := NULLIF(TRIM(COALESCE(v_terms->>'financial_contact_name', v_crm.commercial_owner, '')), '');
  v_display_name := COALESCE(NULLIF(TRIM(v_crm.trade_name), ''), v_crm.legal_name);

  SELECT client_id INTO v_client_id
  FROM public.crm_company_billing_clients
  WHERE crm_company_id = p_crm_company_id AND establishment_id = p_establishment_id;

  IF v_client_id IS NULL THEN
    SELECT id INTO v_client_id
    FROM public.clients
    WHERE establishment_id = p_establishment_id AND crm_company_id = p_crm_company_id
    LIMIT 1;
  END IF;

  IF v_client_id IS NULL THEN
    INSERT INTO public.clients (
      establishment_id,
      crm_company_id,
      full_name,
      email,
      phone,
      document_number,
      document_type,
      address,
      city,
      state,
      postal_code,
      country,
      notes,
      updated_at
    ) VALUES (
      p_establishment_id,
      p_crm_company_id,
      v_display_name,
      v_billing_email,
      v_crm.phone,
      v_crm.document_number,
      CASE WHEN v_crm.document_number IS NOT NULL AND length(regexp_replace(v_crm.document_number, '\D', '', 'g')) > 11
        THEN 'cnpj' ELSE 'cpf' END,
      v_crm.address,
      NULLIF(TRIM(v_terms->>'city'), ''),
      NULLIF(TRIM(v_terms->>'state'), ''),
      NULLIF(TRIM(v_terms->>'postal_code'), ''),
      COALESCE(NULLIF(TRIM(v_terms->>'country'), ''), 'Brasil'),
      COALESCE(v_crm.notes, '') || CASE
        WHEN v_financial_contact IS NOT NULL THEN E'\nContato financeiro: ' || v_financial_contact
        ELSE ''
      END,
      NOW()
    )
    RETURNING id INTO v_client_id;
  ELSE
    UPDATE public.clients
    SET
      crm_company_id = p_crm_company_id,
      full_name = v_display_name,
      email = COALESCE(v_billing_email, email),
      phone = COALESCE(v_crm.phone, phone),
      document_number = COALESCE(v_crm.document_number, document_number),
      document_type = CASE
        WHEN v_crm.document_number IS NOT NULL AND length(regexp_replace(v_crm.document_number, '\D', '', 'g')) > 11
        THEN 'cnpj' ELSE COALESCE(document_type, 'cpf') END,
      address = COALESCE(v_crm.address, address),
      city = COALESCE(NULLIF(TRIM(v_terms->>'city'), ''), city),
      state = COALESCE(NULLIF(TRIM(v_terms->>'state'), ''), state),
      postal_code = COALESCE(NULLIF(TRIM(v_terms->>'postal_code'), ''), postal_code),
      updated_at = NOW()
    WHERE id = v_client_id;
  END IF;

  INSERT INTO public.crm_company_billing_clients (crm_company_id, establishment_id, client_id, updated_at)
  VALUES (p_crm_company_id, p_establishment_id, v_client_id, NOW())
  ON CONFLICT (crm_company_id, establishment_id)
  DO UPDATE SET client_id = EXCLUDED.client_id, updated_at = NOW();

  RETURN v_client_id;
END;
$$;

COMMENT ON FUNCTION public.sync_crm_company_billing_client IS
  'Cria/atualiza client financeiro do estabelecimento a partir de crm_companies (Reserva Faturada fase 1).';

CREATE OR REPLACE FUNCTION public.get_crm_company_financial_summary(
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
  v_crm public.crm_companies%ROWTYPE;
  v_doc TEXT;
  v_result JSONB;
BEGIN
  SELECT * INTO v_crm FROM public.crm_companies WHERE id = p_crm_company_id AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'company_not_found');
  END IF;

  SELECT client_id INTO v_client_id
  FROM public.crm_company_billing_clients
  WHERE crm_company_id = p_crm_company_id AND establishment_id = p_establishment_id;

  v_doc := NULLIF(regexp_replace(COALESCE(v_crm.document_number, ''), '\D', '', 'g'), '');

  WITH ar_rows AS (
    SELECT ar.*
    FROM public.accounts_receivable ar
    WHERE ar.establishment_id = p_establishment_id
      AND ar.status <> 'cancelled'
      AND (
        (v_client_id IS NOT NULL AND ar.client_id = v_client_id)
        OR (v_doc IS NOT NULL AND regexp_replace(COALESCE(ar.debtor_document, ''), '\D', '', 'g') = v_doc)
        OR (ar.metadata->>'crm_company_id')::uuid = p_crm_company_id
      )
  ),
  agg AS (
    SELECT
      COUNT(*)::int AS invoice_count,
      COALESCE(SUM(amount), 0)::numeric(14,2) AS total_billed,
      COALESCE(SUM(paid_amount), 0)::numeric(14,2) AS total_received,
      COALESCE(SUM(GREATEST(0, amount - paid_amount)), 0)::numeric(14,2) AS total_pending,
      COALESCE(SUM(
        CASE WHEN status = 'overdue' OR (due_date < CURRENT_DATE AND GREATEST(0, amount - paid_amount) > 0.01)
        THEN GREATEST(0, amount - paid_amount) ELSE 0 END
      ), 0)::numeric(14,2) AS total_overdue
    FROM ar_rows
  ),
  recent AS (
    SELECT jsonb_agg(
      jsonb_build_object(
        'id', ar.id,
        'description', ar.description,
        'amount', ar.amount,
        'paid_amount', ar.paid_amount,
        'due_date', ar.due_date,
        'status', ar.status,
        'reservation_id', ar.reservation_id,
        'created_at', ar.created_at
      ) ORDER BY ar.created_at DESC
    ) AS items
    FROM (SELECT * FROM ar_rows ORDER BY created_at DESC LIMIT 25) ar
  )
  SELECT jsonb_build_object(
    'crm_company_id', p_crm_company_id,
    'establishment_id', p_establishment_id,
    'billing_client_id', v_client_id,
    'invoice_count', agg.invoice_count,
    'total_billed', agg.total_billed,
    'total_received', agg.total_received,
    'total_pending', agg.total_pending,
    'total_overdue', agg.total_overdue,
    'recent_receivables', COALESCE(recent.items, '[]'::jsonb)
  )
  INTO v_result
  FROM agg, recent;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.sync_crm_company_billing_client(UUID, UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_crm_company_financial_summary(UUID, UUID) TO authenticated, service_role;