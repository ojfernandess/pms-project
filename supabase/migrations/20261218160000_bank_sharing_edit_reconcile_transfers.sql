-- Fase 2: editar sharing, conciliação com quitações, transferências e intercompany.

-- ---------------------------------------------------------------------------
-- bank_reconciliation ↔ financial_title_settlements
-- ---------------------------------------------------------------------------
ALTER TABLE public.bank_reconciliation
  ADD COLUMN IF NOT EXISTS matched_financial_settlement_id UUID
    REFERENCES public.financial_title_settlements(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_reconciliation_settlement_unique
  ON public.bank_reconciliation(matched_financial_settlement_id)
  WHERE matched_financial_settlement_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bank_reconciliation_pending_account
  ON public.bank_reconciliation(bank_account_id, reconciliation_status)
  WHERE reconciliation_status = 'pending';

-- ---------------------------------------------------------------------------
-- Movimentações: tipo (operacional / transferência / intercompany)
-- ---------------------------------------------------------------------------
ALTER TABLE public.bank_account_movements
  ADD COLUMN IF NOT EXISTS movement_kind TEXT NOT NULL DEFAULT 'operational';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bank_account_movements_kind_check'
  ) THEN
    ALTER TABLE public.bank_account_movements
      ADD CONSTRAINT bank_account_movements_kind_check
      CHECK (movement_kind IN ('operational', 'transfer', 'intercompany'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Intercompany (contas de empresas/CNPJ diferentes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.financial_intercompany_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_pair_id UUID NOT NULL,
  from_company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  to_company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  from_bank_account_id UUID NOT NULL REFERENCES public.bank_accounts(id) ON DELETE RESTRICT,
  to_bank_account_id UUID NOT NULL REFERENCES public.bank_accounts(id) ON DELETE RESTRICT,
  amount DECIMAL(14, 2) NOT NULL CHECK (amount > 0),
  effective_date DATE NOT NULL,
  establishment_id_context UUID REFERENCES public.establishments(id) ON DELETE SET NULL,
  reference TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'settled', 'cancelled')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_financial_intercompany_pair
  ON public.financial_intercompany_entries(transfer_pair_id);

-- ---------------------------------------------------------------------------
-- Consulta sharing (edição)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_bank_account_sharing(p_bank_account_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ba public.bank_accounts%ROWTYPE;
  v_ids JSONB;
BEGIN
  SELECT * INTO v_ba FROM public.bank_accounts WHERE id = p_bank_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta bancária não encontrada';
  END IF;

  IF NOT public.user_can_access_establishment(auth.uid(), v_ba.establishment_id) THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  SELECT COALESCE(jsonb_agg(a.establishment_id ORDER BY e.name), '[]'::jsonb)
  INTO v_ids
  FROM public.bank_account_establishment_access a
  JOIN public.establishments e ON e.id = a.establishment_id
  WHERE a.bank_account_id = p_bank_account_id
    AND a.revoked_at IS NULL;

  RETURN jsonb_build_object(
    'bank_account_id', v_ba.id,
    'home_establishment_id', v_ba.establishment_id,
    'company_id', v_ba.company_id,
    'sharing_scope', v_ba.sharing_scope,
    'establishment_ids', v_ids,
    'bank_name', v_ba.bank_name,
    'account_number', v_ba.account_number
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Auto-match extrato importado ↔ quitações (nível conta bancária)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_match_bank_reconciliation_to_settlements(
  p_establishment_id UUID DEFAULT NULL,
  p_bank_account_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_br public.bank_reconciliation%ROWTYPE;
  v_settlement_id UUID;
  v_matched INTEGER := 0;
BEGIN
  FOR v_br IN
    SELECT *
    FROM public.bank_reconciliation br
    WHERE br.reconciliation_status = 'pending'
      AND br.bank_account_id IS NOT NULL
      AND br.matched_financial_settlement_id IS NULL
      AND (
        p_bank_account_id IS NULL OR br.bank_account_id = p_bank_account_id
      )
      AND (
        p_establishment_id IS NULL OR br.establishment_id = p_establishment_id
      )
  LOOP
    IF NOT public.user_can_access_establishment(auth.uid(), v_br.establishment_id) THEN
      CONTINUE;
    END IF;

    IF v_br.transaction_type = 'credit' THEN
      SELECT s.id INTO v_settlement_id
      FROM public.financial_title_settlements s
      WHERE s.bank_account_id = v_br.bank_account_id
        AND s.direction = 'receipt'
        AND s.reversed_at IS NULL
        AND ABS(s.amount - v_br.amount) < 0.02
        AND ABS(s.effective_date - v_br.transaction_date) <= 2
        AND NOT EXISTS (
          SELECT 1 FROM public.bank_reconciliation br2
          WHERE br2.matched_financial_settlement_id = s.id
            AND br2.id <> v_br.id
        )
      ORDER BY ABS(s.effective_date - v_br.transaction_date), s.created_at DESC
      LIMIT 1;
    ELSIF v_br.transaction_type = 'debit' THEN
      SELECT s.id INTO v_settlement_id
      FROM public.financial_title_settlements s
      WHERE s.bank_account_id = v_br.bank_account_id
        AND s.direction = 'disbursement'
        AND s.reversed_at IS NULL
        AND ABS(s.amount - v_br.amount) < 0.02
        AND ABS(s.effective_date - v_br.transaction_date) <= 2
        AND NOT EXISTS (
          SELECT 1 FROM public.bank_reconciliation br2
          WHERE br2.matched_financial_settlement_id = s.id
            AND br2.id <> v_br.id
        )
      ORDER BY ABS(s.effective_date - v_br.transaction_date), s.created_at DESC
      LIMIT 1;
    ELSE
      v_settlement_id := NULL;
    END IF;

    IF v_settlement_id IS NOT NULL THEN
      UPDATE public.bank_reconciliation
      SET
        reconciliation_status = 'auto_matched',
        matched_financial_settlement_id = v_settlement_id,
        matched_at = NOW(),
        matched_by = auth.uid(),
        matching_rules = COALESCE(matching_rules, '[]'::jsonb) || jsonb_build_array('Quitação financeira (valor e data)')
      WHERE id = v_br.id;

      v_matched := v_matched + 1;
    END IF;
  END LOOP;

  RETURN v_matched;
END;
$$;

-- ---------------------------------------------------------------------------
-- Transferência entre contas (+ intercompany se CNPJ/empresa diferente)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_bank_account_transfer(
  p_from_bank_account_id UUID,
  p_to_bank_account_id UUID,
  p_amount NUMERIC,
  p_effective_date DATE DEFAULT CURRENT_DATE,
  p_establishment_id UUID DEFAULT NULL,
  p_reference TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_allow_intercompany BOOLEAN DEFAULT false
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_from public.bank_accounts%ROWTYPE;
  v_to public.bank_accounts%ROWTYPE;
  v_pair UUID := gen_random_uuid();
  v_ctx_est UUID;
  v_from_company UUID;
  v_to_company UUID;
  v_intercompany BOOLEAN;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor da transferência deve ser maior que zero';
  END IF;

  IF p_from_bank_account_id = p_to_bank_account_id THEN
    RAISE EXCEPTION 'Contas de origem e destino devem ser diferentes';
  END IF;

  SELECT * INTO v_from FROM public.bank_accounts WHERE id = p_from_bank_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta de origem não encontrada';
  END IF;

  SELECT * INTO v_to FROM public.bank_accounts WHERE id = p_to_bank_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta de destino não encontrada';
  END IF;

  v_from_company := COALESCE(v_from.company_id, (SELECT company_id FROM establishments WHERE id = v_from.establishment_id));
  v_to_company := COALESCE(v_to.company_id, (SELECT company_id FROM establishments WHERE id = v_to.establishment_id));
  v_intercompany := v_from_company IS DISTINCT FROM v_to_company;

  IF v_intercompany AND NOT COALESCE(p_allow_intercompany, false) THEN
    RAISE EXCEPTION 'Transferência entre empresas distintas exige confirmação intercompany (CNPJ diferente)';
  END IF;

  v_ctx_est := COALESCE(p_establishment_id, v_from.establishment_id);
  PERFORM public.assert_bank_account_usable(p_from_bank_account_id, v_ctx_est);

  IF NOT public.user_can_access_establishment(auth.uid(), v_ctx_est) THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  IF NOT public.establishment_can_use_bank_account(p_to_bank_account_id, v_ctx_est)
     AND v_to.establishment_id IS DISTINCT FROM v_ctx_est
     AND v_to.sharing_scope <> 'company' THEN
    -- destino em outra empresa: só via intercompany
    IF NOT v_intercompany THEN
      PERFORM public.assert_bank_account_usable(p_to_bank_account_id, v_to.establishment_id);
    END IF;
  END IF;

  INSERT INTO public.bank_account_movements (
    bank_account_id, company_id, establishment_id, direction, amount, effective_date,
    payment_method, reference, description, transfer_pair_id, movement_kind, metadata, created_by
  ) VALUES (
    p_from_bank_account_id,
    v_from_company,
    v_ctx_est,
    'outflow',
    ROUND(p_amount, 2),
    COALESCE(p_effective_date, CURRENT_DATE),
    'transfer',
    p_reference,
    format('Transferência para conta %s', v_to.bank_name),
    v_pair,
    CASE WHEN v_intercompany THEN 'intercompany' ELSE 'transfer' END,
    jsonb_build_object('to_bank_account_id', p_to_bank_account_id, 'intercompany', v_intercompany),
    auth.uid()
  );

  INSERT INTO public.bank_account_movements (
    bank_account_id, company_id, establishment_id, direction, amount, effective_date,
    payment_method, reference, description, transfer_pair_id, movement_kind, metadata, created_by
  ) VALUES (
    p_to_bank_account_id,
    v_to_company,
    COALESCE(
      CASE WHEN public.establishment_can_use_bank_account(p_to_bank_account_id, v_ctx_est) THEN v_ctx_est ELSE NULL END,
      v_to.establishment_id
    ),
    'inflow',
    ROUND(p_amount, 2),
    COALESCE(p_effective_date, CURRENT_DATE),
    'transfer',
    p_reference,
    format('Transferência da conta %s', v_from.bank_name),
    v_pair,
    CASE WHEN v_intercompany THEN 'intercompany' ELSE 'transfer' END,
    jsonb_build_object('from_bank_account_id', p_from_bank_account_id, 'intercompany', v_intercompany),
    auth.uid()
  );

  IF v_intercompany THEN
    INSERT INTO public.financial_intercompany_entries (
      transfer_pair_id,
      from_company_id,
      to_company_id,
      from_bank_account_id,
      to_bank_account_id,
      amount,
      effective_date,
      establishment_id_context,
      reference,
      notes,
      created_by
    ) VALUES (
      v_pair,
      v_from_company,
      v_to_company,
      p_from_bank_account_id,
      p_to_bank_account_id,
      ROUND(p_amount, 2),
      COALESCE(p_effective_date, CURRENT_DATE),
      v_ctx_est,
      p_reference,
      p_notes,
      auth.uid()
    );
  END IF;

  RETURN v_pair;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_bank_account_sharing(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.auto_match_bank_reconciliation_to_settlements(UUID, UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_bank_account_transfer(UUID, UUID, NUMERIC, DATE, UUID, TEXT, TEXT, BOOLEAN) TO authenticated;