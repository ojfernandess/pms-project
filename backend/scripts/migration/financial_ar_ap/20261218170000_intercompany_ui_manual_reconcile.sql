-- Intercompany: listagem/quitação + match manual extrato ↔ quitação

CREATE OR REPLACE FUNCTION public.list_financial_intercompany_entries(
  p_status TEXT DEFAULT NULL,
  p_limit INTEGER DEFAULT 100
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.effective_date DESC, t.created_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      e.id,
      e.transfer_pair_id,
      e.from_company_id,
      fc.name AS from_company_name,
      e.to_company_id,
      tc.name AS to_company_name,
      e.from_bank_account_id,
      baf.bank_name AS from_bank_name,
      baf.account_number AS from_account_number,
      e.to_bank_account_id,
      bat.bank_name AS to_bank_name,
      bat.account_number AS to_account_number,
      e.amount,
      e.effective_date,
      e.establishment_id_context,
      est.name AS establishment_context_name,
      e.reference,
      e.notes,
      e.status,
      e.created_at
    FROM public.financial_intercompany_entries e
    JOIN public.companies fc ON fc.id = e.from_company_id
    JOIN public.companies tc ON tc.id = e.to_company_id
    JOIN public.bank_accounts baf ON baf.id = e.from_bank_account_id
    JOIN public.bank_accounts bat ON bat.id = e.to_bank_account_id
    LEFT JOIN public.establishments est ON est.id = e.establishment_id_context
    WHERE (p_status IS NULL OR e.status = p_status)
      AND (
        (e.establishment_id_context IS NOT NULL AND public.user_can_access_establishment(auth.uid(), e.establishment_id_context))
        OR EXISTS (
          SELECT 1 FROM public.establishments ex
          WHERE ex.company_id IN (e.from_company_id, e.to_company_id)
            AND public.user_can_access_establishment(auth.uid(), ex.id)
        )
      )
    ORDER BY e.effective_date DESC, e.created_at DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 100), 500))
  ) t;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.settle_financial_intercompany_entry(
  p_entry_id UUID,
  p_notes TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_e public.financial_intercompany_entries%ROWTYPE;
BEGIN
  SELECT * INTO v_e FROM public.financial_intercompany_entries WHERE id = p_entry_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registro intercompany não encontrado';
  END IF;

  IF v_e.establishment_id_context IS NOT NULL
     AND NOT public.user_can_access_establishment(auth.uid(), v_e.establishment_id_context) THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.establishments ex
      WHERE ex.company_id IN (v_e.from_company_id, v_e.to_company_id)
        AND public.user_can_access_establishment(auth.uid(), ex.id)
    ) THEN
      RAISE EXCEPTION 'Sem permissão';
    END IF;
  END IF;

  IF v_e.status <> 'open' THEN
    RAISE EXCEPTION 'Somente obrigações em aberto podem ser baixadas';
  END IF;

  UPDATE public.financial_intercompany_entries
  SET
    status = 'settled',
    notes = CASE
      WHEN p_notes IS NOT NULL AND length(trim(p_notes)) > 0 THEN trim(p_notes)
      ELSE notes
    END
  WHERE id = p_entry_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.list_settlements_for_manual_reconciliation(
  p_reconciliation_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_br public.bank_reconciliation%ROWTYPE;
  v_result JSONB;
BEGIN
  SELECT * INTO v_br FROM public.bank_reconciliation WHERE id = p_reconciliation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transação de conciliação não encontrada';
  END IF;

  IF NOT public.user_can_access_establishment(auth.uid(), v_br.establishment_id) THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  IF v_br.bank_account_id IS NULL THEN
    RAISE EXCEPTION 'Transação sem conta bancária vinculada';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.score DESC, x.effective_date DESC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      s.id,
      s.establishment_id,
      e.name AS establishment_name,
      s.direction,
      s.amount,
      s.effective_date,
      s.payment_method,
      s.reference,
      s.accounts_receivable_id,
      s.accounts_payable_id,
      ar.description AS receivable_description,
      (
        CASE WHEN ABS(s.amount - v_br.amount) < 0.02 THEN 30 ELSE 0 END
        + GREATEST(0, 10 - ABS(s.effective_date - v_br.transaction_date))
      ) AS score
    FROM public.financial_title_settlements s
    JOIN public.establishments e ON e.id = s.establishment_id
    LEFT JOIN public.accounts_receivable ar ON ar.id = s.accounts_receivable_id
    WHERE s.bank_account_id = v_br.bank_account_id
      AND s.reversed_at IS NULL
      AND (
        (v_br.transaction_type = 'credit' AND s.direction = 'receipt')
        OR (v_br.transaction_type = 'debit' AND s.direction = 'disbursement')
        OR v_br.transaction_type IS NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.bank_reconciliation br2
        WHERE br2.matched_financial_settlement_id = s.id
          AND br2.id <> v_br.id
      )
    ORDER BY score DESC, s.effective_date DESC
    LIMIT 80
  ) x;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.manual_match_bank_reconciliation_settlement(
  p_reconciliation_id UUID,
  p_settlement_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_br public.bank_reconciliation%ROWTYPE;
  v_s public.financial_title_settlements%ROWTYPE;
  v_status TEXT := 'manual_matched';
  v_rules JSONB := '[]'::jsonb;
BEGIN
  SELECT * INTO v_br FROM public.bank_reconciliation WHERE id = p_reconciliation_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transação não encontrada';
  END IF;

  IF NOT public.user_can_access_establishment(auth.uid(), v_br.establishment_id) THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  IF v_br.reconciliation_status NOT IN ('pending', 'divergent') THEN
    RAISE EXCEPTION 'Transação já conciliada';
  END IF;

  SELECT * INTO v_s FROM public.financial_title_settlements WHERE id = p_settlement_id;
  IF NOT FOUND OR v_s.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Quitação inválida';
  END IF;

  IF v_br.bank_account_id IS NULL OR v_s.bank_account_id IS DISTINCT FROM v_br.bank_account_id THEN
    RAISE EXCEPTION 'Quitação deve usar a mesma conta bancária da transação';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.bank_reconciliation br2
    WHERE br2.matched_financial_settlement_id = p_settlement_id
      AND br2.id <> p_reconciliation_id
  ) THEN
    RAISE EXCEPTION 'Quitação já vinculada a outra transação';
  END IF;

  IF ABS(v_s.amount - v_br.amount) >= 0.02
     OR ABS(v_s.effective_date - v_br.transaction_date) > 7 THEN
    v_status := 'divergent';
    v_rules := jsonb_build_array('Match manual com divergência de valor ou data');
  ELSE
    v_rules := jsonb_build_array('Match manual com quitação financeira');
  END IF;

  UPDATE public.bank_reconciliation
  SET
    reconciliation_status = v_status,
    matched_financial_settlement_id = p_settlement_id,
    matched_payment_id = NULL,
    matched_accounts_receivable_id = CASE WHEN v_s.accounts_receivable_id IS NOT NULL THEN v_s.accounts_receivable_id ELSE NULL END,
    matched_accounts_payable_id = CASE WHEN v_s.accounts_payable_id IS NOT NULL THEN v_s.accounts_payable_id ELSE NULL END,
    matched_at = NOW(),
    matched_by = auth.uid(),
    matching_rules = v_rules
  WHERE id = p_reconciliation_id;
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_financial_intercompany_entries(TEXT, INTEGER) TO authenticated;
GRANT EXECUTE ON FUNCTION public.settle_financial_intercompany_entry(UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_settlements_for_manual_reconciliation(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.manual_match_bank_reconciliation_settlement(UUID, UUID) TO authenticated;