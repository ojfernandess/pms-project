-- Reserva Faturada — Fase 5: dashboard corporativo + permissões financial_billed

CREATE OR REPLACE FUNCTION public.is_corporate_billing_title(ar public.accounts_receivable)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT
    COALESCE(ar.metadata ->> 'billing_scope', '') = 'company'
    OR COALESCE((ar.metadata ->> 'consolidated_billed_invoice')::boolean, false) = true;
$$;

CREATE OR REPLACE FUNCTION public.get_corporate_billing_dashboard(
  p_establishment_id UUID,
  p_date_from DATE DEFAULT (CURRENT_DATE - INTERVAL '90 days')::date,
  p_date_to DATE DEFAULT CURRENT_DATE
)
RETURNS JSONB
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_result JSONB;
BEGIN
  IF p_establishment_id IS NULL THEN
    RAISE EXCEPTION 'establishment_id obrigatório';
  END IF;
  IF p_date_from > p_date_to THEN
    RAISE EXCEPTION 'Período inválido';
  END IF;

  WITH titles AS (
    SELECT ar.*
    FROM public.accounts_receivable ar
    WHERE ar.establishment_id = p_establishment_id
      AND ar.status <> 'cancelled'
      AND public.is_corporate_billing_title(ar)
      AND NOT (ar.metadata ? 'consolidated_parent_receivable_id')
  ),
  in_period AS (
    SELECT *
    FROM titles
    WHERE COALESCE(issue_date, created_at::date) BETWEEN p_date_from AND p_date_to
  ),
  kpis AS (
    SELECT
      (SELECT COALESCE(SUM(amount), 0)::numeric(14, 2) FROM in_period) AS total_invoiced_period,
      (SELECT COALESCE(SUM(paid_amount), 0)::numeric(14, 2) FROM in_period) AS total_received_on_titles_period,
      (SELECT COALESCE(SUM(GREATEST(0, amount - paid_amount)), 0)::numeric(14, 2) FROM titles) AS total_pending,
      (SELECT COALESCE(SUM(
        CASE WHEN status = 'overdue' OR (due_date < CURRENT_DATE AND GREATEST(0, amount - paid_amount) > 0.02)
        THEN GREATEST(0, amount - paid_amount) ELSE 0 END
      ), 0)::numeric(14, 2) FROM titles) AS total_overdue,
      (SELECT COUNT(*)::int FROM titles WHERE status IN ('partial', 'pending', 'overdue') AND GREATEST(0, amount - paid_amount) > 0.02) AS open_title_count,
      (SELECT COUNT(*)::int FROM titles WHERE status = 'partial') AS partial_count,
      (SELECT COUNT(*)::int FROM in_period) AS titles_issued_period,
      (SELECT COUNT(DISTINCT COALESCE(metadata ->> 'crm_company_id', client_id::text))::int FROM titles) AS companies_with_balance
  ),
  settlements_period AS (
    SELECT COALESCE(SUM(fts.amount), 0)::numeric(14, 2) AS received_settlements
    FROM public.financial_title_settlements fts
    JOIN titles t ON t.id = fts.accounts_receivable_id
    WHERE fts.direction = 'receipt'
      AND fts.reversed_at IS NULL
      AND fts.effective_date BETWEEN p_date_from AND p_date_to
  ),
  reservations_billed AS (
    SELECT COUNT(*)::int AS cnt
    FROM public.reservations r
    WHERE r.establishment_id = p_establishment_id
      AND r.billing_mode IN ('invoiced', 'mixed')
      AND r.status <> 'cancelled'
      AND r.checkout_date BETWEEN p_date_from AND p_date_to
  ),
  by_month AS (
    SELECT jsonb_agg(jsonb_build_object(
      'month', to_char(m.month_start, 'YYYY-MM'),
      'invoiced', m.invoiced,
      'received', m.received
    ) ORDER BY m.month_start) AS items
    FROM (
      SELECT
        date_trunc('month', COALESCE(ar.issue_date, ar.created_at::date))::date AS month_start,
        SUM(ar.amount)::numeric(14, 2) AS invoiced,
        SUM(ar.paid_amount)::numeric(14, 2) AS received
      FROM in_period ar
      GROUP BY 1
    ) m
  ),
  by_company AS (
    SELECT jsonb_agg(jsonb_build_object(
      'crm_company_id', c.crm_company_id,
      'company_name', c.company_name,
      'invoice_count', c.invoice_count,
      'total_billed', c.total_billed,
      'total_received', c.total_received,
      'total_pending', c.total_pending,
      'total_overdue', c.total_overdue
    ) ORDER BY c.total_pending DESC, c.company_name) AS items
    FROM (
      SELECT
        COALESCE((t.metadata ->> 'crm_company_id')::uuid, cbc.crm_company_id) AS crm_company_id,
        COALESCE(cc.trade_name, cc.legal_name, t.debtor_name, 'Sem empresa') AS company_name,
        COUNT(*)::int AS invoice_count,
        SUM(t.amount)::numeric(14, 2) AS total_billed,
        SUM(t.paid_amount)::numeric(14, 2) AS total_received,
        SUM(GREATEST(0, t.amount - t.paid_amount))::numeric(14, 2) AS total_pending,
        SUM(CASE WHEN t.status = 'overdue' OR (t.due_date < CURRENT_DATE AND GREATEST(0, t.amount - t.paid_amount) > 0.02)
          THEN GREATEST(0, t.amount - t.paid_amount) ELSE 0 END)::numeric(14, 2) AS total_overdue
      FROM titles t
      LEFT JOIN public.crm_company_billing_clients cbc
        ON cbc.establishment_id = t.establishment_id AND cbc.client_id = t.client_id
      LEFT JOIN public.crm_companies cc ON cc.id = COALESCE((t.metadata ->> 'crm_company_id')::uuid, cbc.crm_company_id)
      GROUP BY 1, 2
    ) c
  ),
  consolidated AS (
    SELECT COUNT(*)::int AS consolidated_invoices
    FROM public.financial_billed_invoices fbi
    WHERE fbi.establishment_id = p_establishment_id
      AND fbi.status <> 'cancelled'
      AND fbi.issue_date BETWEEN p_date_from AND p_date_to
  )
  SELECT jsonb_build_object(
    'establishment_id', p_establishment_id,
    'date_from', p_date_from,
    'date_to', p_date_to,
    'total_invoiced_period', k.total_invoiced_period,
    'total_received_settlements_period', sp.received_settlements,
    'total_received_on_titles_period', k.total_received_on_titles_period,
    'total_pending', k.total_pending,
    'total_overdue', k.total_overdue,
    'open_title_count', k.open_title_count,
    'partial_count', k.partial_count,
    'titles_issued_period', k.titles_issued_period,
    'reservations_billed_checkout_period', rb.cnt,
    'consolidated_invoices_period', con.consolidated_invoices,
    'companies_with_balance', k.companies_with_balance,
    'by_month', COALESCE(bm.items, '[]'::jsonb),
    'by_company', COALESCE(bc.items, '[]'::jsonb)
  )
  INTO v_result
  FROM kpis k, settlements_period sp, reservations_billed rb, by_month bm, by_company bc, consolidated con;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_corporate_billing_dashboard(UUID, DATE, DATE) TO authenticated, service_role;

-- Permissões padrão financial_billed por cargo
UPDATE public.employee_roles
SET permissions = permissions || jsonb_build_object(
  'financial_billed',
  CASE code
    WHEN 'manager' THEN jsonb_build_object(
      'read', true, 'create', true, 'update', true,
      'consolidate', true, 'receive', true, 'reverse', true
    )
    WHEN 'financial' THEN jsonb_build_object(
      'read', true, 'create', true, 'update', true,
      'consolidate', true, 'receive', true, 'reverse', true
    )
    WHEN 'operator' THEN jsonb_build_object(
      'read', true, 'create', true, 'update', true,
      'consolidate', false, 'receive', false, 'reverse', false
    )
    WHEN 'sales' THEN jsonb_build_object(
      'read', true, 'create', true, 'update', false,
      'consolidate', false, 'receive', false, 'reverse', false
    )
    ELSE jsonb_build_object(
      'read', false, 'create', false, 'update', false,
      'consolidate', false, 'receive', false, 'reverse', false
    )
  END
),
updated_at = NOW()
WHERE code IN ('manager', 'financial', 'operator', 'sales', 'housekeeping', 'maintenance', 'owner');

COMMENT ON FUNCTION public.get_corporate_billing_dashboard IS
  'KPIs Reserva Faturada: títulos empresa/consolidados, recebimentos, ranking por empresa.';