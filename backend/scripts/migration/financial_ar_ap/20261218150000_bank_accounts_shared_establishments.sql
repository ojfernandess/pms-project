-- Contas bancárias compartilhadas entre estabelecimentos (mesma company).
-- Integração com quitações AR/AP e extrato consolidado.

-- ---------------------------------------------------------------------------
-- Extensão bank_accounts
-- ---------------------------------------------------------------------------
ALTER TABLE public.bank_accounts
  ADD COLUMN IF NOT EXISTS company_id UUID REFERENCES public.companies(id) ON DELETE RESTRICT;

ALTER TABLE public.bank_accounts
  ADD COLUMN IF NOT EXISTS sharing_scope TEXT NOT NULL DEFAULT 'exclusive';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'bank_accounts_sharing_scope_check'
  ) THEN
    ALTER TABLE public.bank_accounts
      ADD CONSTRAINT bank_accounts_sharing_scope_check
      CHECK (sharing_scope IN ('exclusive', 'selected', 'company'));
  END IF;
END $$;

ALTER TABLE public.bank_accounts
  ADD COLUMN IF NOT EXISTS opening_balance DECIMAL(14, 2) NOT NULL DEFAULT 0;

UPDATE public.bank_accounts ba
SET company_id = e.company_id
FROM public.establishments e
WHERE e.id = ba.establishment_id
  AND ba.company_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_bank_accounts_company ON public.bank_accounts(company_id);

-- ---------------------------------------------------------------------------
-- Acesso por estabelecimento
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bank_account_establishment_access (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id UUID NOT NULL REFERENCES public.bank_accounts(id) ON DELETE CASCADE,
  establishment_id UUID NOT NULL REFERENCES public.establishments(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  granted_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  revoked_at TIMESTAMPTZ,
  revoked_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  CONSTRAINT bank_account_establishment_access_unique UNIQUE (bank_account_id, establishment_id)
);

CREATE INDEX IF NOT EXISTS idx_baea_bank ON public.bank_account_establishment_access(bank_account_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_baea_establishment ON public.bank_account_establishment_access(establishment_id)
  WHERE revoked_at IS NULL;

-- Auditoria de configuração de sharing
CREATE TABLE IF NOT EXISTS public.bank_account_config_audit (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id UUID NOT NULL REFERENCES public.bank_accounts(id) ON DELETE CASCADE,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  action_type TEXT NOT NULL CHECK (action_type IN ('create', 'update_sharing', 'revoke_access', 'restore_access')),
  old_values JSONB,
  new_values JSONB,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Backfill: contas existentes = exclusivas + 1 acesso
INSERT INTO public.bank_account_establishment_access (bank_account_id, establishment_id, company_id, granted_by)
SELECT ba.id, ba.establishment_id, ba.company_id, ba.created_by
FROM public.bank_accounts ba
WHERE ba.company_id IS NOT NULL
ON CONFLICT (bank_account_id, establishment_id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- Movimentações no nível da conta (extrato consolidado)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.bank_account_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  bank_account_id UUID NOT NULL REFERENCES public.bank_accounts(id) ON DELETE RESTRICT,
  company_id UUID NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  establishment_id UUID NOT NULL REFERENCES public.establishments(id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('inflow', 'outflow')),
  amount DECIMAL(14, 2) NOT NULL CHECK (amount > 0),
  effective_date DATE NOT NULL,
  payment_method TEXT,
  reference TEXT,
  description TEXT,
  financial_settlement_id UUID REFERENCES public.financial_title_settlements(id) ON DELETE SET NULL,
  accounts_receivable_id UUID REFERENCES public.accounts_receivable(id) ON DELETE SET NULL,
  accounts_payable_id UUID REFERENCES public.accounts_payable(id) ON DELETE SET NULL,
  reservation_id UUID REFERENCES public.reservations(id) ON DELETE SET NULL,
  transfer_pair_id UUID,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_bank_account_movements_settlement_unique
  ON public.bank_account_movements(financial_settlement_id)
  WHERE financial_settlement_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_bank_account_movements_account_date
  ON public.bank_account_movements(bank_account_id, effective_date DESC);

CREATE INDEX IF NOT EXISTS idx_bank_account_movements_establishment
  ON public.bank_account_movements(establishment_id, effective_date DESC);

ALTER TABLE public.financial_title_settlements
  ADD COLUMN IF NOT EXISTS bank_account_id UUID REFERENCES public.bank_accounts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_financial_title_settlements_bank_account
  ON public.financial_title_settlements(bank_account_id)
  WHERE bank_account_id IS NOT NULL AND reversed_at IS NULL;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bank_account_resolve_company(p_bank_account_id UUID)
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(ba.company_id, e.company_id)
  FROM public.bank_accounts ba
  JOIN public.establishments e ON e.id = ba.establishment_id
  WHERE ba.id = p_bank_account_id;
$$;

CREATE OR REPLACE FUNCTION public.establishment_can_use_bank_account(
  p_bank_account_id UUID,
  p_establishment_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ba public.bank_accounts%ROWTYPE;
  v_est_company UUID;
BEGIN
  SELECT * INTO v_ba FROM public.bank_accounts ba WHERE ba.id = p_bank_account_id;
  IF NOT FOUND OR COALESCE(v_ba.is_active, false) = false THEN
    RETURN false;
  END IF;

  SELECT company_id INTO v_est_company FROM public.establishments WHERE id = p_establishment_id;
  IF v_est_company IS NULL OR v_est_company IS DISTINCT FROM COALESCE(v_ba.company_id, (
    SELECT company_id FROM public.establishments WHERE id = v_ba.establishment_id
  )) THEN
    RETURN false;
  END IF;

  IF v_ba.sharing_scope = 'company' THEN
    RETURN true;
  END IF;

  IF v_ba.sharing_scope = 'exclusive' THEN
    RETURN v_ba.establishment_id = p_establishment_id;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.bank_account_establishment_access a
    WHERE a.bank_account_id = p_bank_account_id
      AND a.establishment_id = p_establishment_id
      AND a.revoked_at IS NULL
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.assert_bank_account_usable(
  p_bank_account_id UUID,
  p_establishment_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_bank_account_id IS NULL THEN
    RETURN;
  END IF;
  IF NOT public.establishment_can_use_bank_account(p_bank_account_id, p_establishment_id) THEN
    RAISE EXCEPTION 'Conta bancária não autorizada para este estabelecimento';
  END IF;
  IF NOT public.user_can_access_establishment(auth.uid(), p_establishment_id) THEN
    RAISE EXCEPTION 'Sem permissão para este estabelecimento';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_bank_movement_from_settlement(p_settlement_id UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_s public.financial_title_settlements%ROWTYPE;
  v_mov_id UUID;
  v_dir TEXT;
  v_desc TEXT;
  v_res_id UUID;
BEGIN
  SELECT * INTO v_s FROM public.financial_title_settlements WHERE id = p_settlement_id;
  IF NOT FOUND OR v_s.reversed_at IS NOT NULL OR v_s.bank_account_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_mov_id FROM public.bank_account_movements
  WHERE financial_settlement_id = p_settlement_id LIMIT 1;
  IF v_mov_id IS NOT NULL THEN
    RETURN v_mov_id;
  END IF;

  IF v_s.direction = 'receipt' THEN
    v_dir := 'inflow';
    v_desc := 'Recebimento — conta a receber';
    SELECT reservation_id INTO v_res_id FROM public.accounts_receivable WHERE id = v_s.accounts_receivable_id;
  ELSE
    v_dir := 'outflow';
    v_desc := 'Pagamento — conta a pagar';
    v_res_id := NULL;
  END IF;

  INSERT INTO public.bank_account_movements (
    bank_account_id,
    company_id,
    establishment_id,
    direction,
    amount,
    effective_date,
    payment_method,
    reference,
    description,
    financial_settlement_id,
    accounts_receivable_id,
    accounts_payable_id,
    reservation_id,
    created_by
  ) VALUES (
    v_s.bank_account_id,
    (SELECT company_id FROM public.establishments WHERE id = v_s.establishment_id),
    v_s.establishment_id,
    v_dir,
    v_s.amount,
    v_s.effective_date,
    v_s.payment_method,
    v_s.reference,
    v_desc,
    v_s.id,
    v_s.accounts_receivable_id,
    v_s.accounts_payable_id,
    v_res_id,
    COALESCE(v_s.created_by, auth.uid())
  )
  RETURNING id INTO v_mov_id;

  RETURN v_mov_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.trg_financial_settlement_bank_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.reversed_at IS NULL AND NEW.bank_account_id IS NOT NULL THEN
    PERFORM public.sync_bank_movement_from_settlement(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS financial_settlement_bank_movement ON public.financial_title_settlements;
CREATE TRIGGER financial_settlement_bank_movement
  AFTER INSERT ON public.financial_title_settlements
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_financial_settlement_bank_movement();

-- ---------------------------------------------------------------------------
-- register_receivable_settlement (+ bank_account_id)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.register_receivable_settlement(
  p_receivable_id UUID,
  p_amount NUMERIC,
  p_effective_date DATE DEFAULT CURRENT_DATE,
  p_payment_method TEXT DEFAULT NULL,
  p_reference TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_batch_id UUID DEFAULT NULL,
  p_bank_account_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ar public.accounts_receivable%ROWTYPE;
  v_existing_id UUID;
  v_settlement_id UUID;
  v_open NUMERIC(12, 2);
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do recebimento deve ser maior que zero';
  END IF;

  SELECT * INTO v_ar FROM public.accounts_receivable WHERE id = p_receivable_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta a receber não encontrada';
  END IF;

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT id INTO v_existing_id
    FROM public.financial_title_settlements
    WHERE establishment_id = v_ar.establishment_id
      AND idempotency_key = p_idempotency_key
    LIMIT 1;
    IF v_existing_id IS NOT NULL THEN
      RETURN v_existing_id;
    END IF;
  END IF;

  PERFORM public.assert_bank_account_usable(p_bank_account_id, v_ar.establishment_id);

  IF v_ar.status = 'cancelled' THEN
    RAISE EXCEPTION 'Conta a receber cancelada';
  END IF;

  v_open := GREATEST(0, v_ar.amount - COALESCE(v_ar.paid_amount, 0));
  IF p_amount > v_open + 0.02 THEN
    RAISE EXCEPTION 'Valor excede o saldo em aberto do título';
  END IF;

  INSERT INTO public.financial_title_settlements (
    establishment_id,
    batch_id,
    direction,
    accounts_receivable_id,
    amount,
    effective_date,
    payment_method,
    reference,
    notes,
    idempotency_key,
    bank_account_id,
    created_by
  ) VALUES (
    v_ar.establishment_id,
    p_batch_id,
    'receipt',
    p_receivable_id,
    ROUND(p_amount, 2),
    COALESCE(p_effective_date, CURRENT_DATE),
    p_payment_method,
    p_reference,
    p_notes,
    NULLIF(trim(p_idempotency_key), ''),
    p_bank_account_id,
    auth.uid()
  )
  RETURNING id INTO v_settlement_id;

  PERFORM public.recalculate_accounts_receivable_paid(p_receivable_id);

  PERFORM public.write_financial_audit(
    v_ar.establishment_id,
    'settlement',
    'accounts_receivable',
    p_receivable_id,
    jsonb_build_object('paid_amount', v_ar.paid_amount, 'bank_account_id', p_bank_account_id),
    (SELECT to_jsonb(ar.*) FROM public.accounts_receivable ar WHERE ar.id = p_receivable_id),
    format('Recebimento de %s (settlement %s)', p_amount, v_settlement_id)
  );

  RETURN v_settlement_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.register_receivable_settlement_batch(
  p_establishment_id UUID,
  p_items JSONB,
  p_effective_date DATE DEFAULT CURRENT_DATE,
  p_payment_method TEXT DEFAULT NULL,
  p_reference TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_bank_account_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch_id UUID;
  v_total NUMERIC(12, 2) := 0;
  v_item JSONB;
  v_ar_id UUID;
  v_amount NUMERIC;
BEGIN
  PERFORM public.assert_bank_account_usable(p_bank_account_id, p_establishment_id);

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT id INTO v_batch_id
    FROM public.financial_settlement_batches
    WHERE establishment_id = p_establishment_id
      AND idempotency_key = p_idempotency_key
    LIMIT 1;
    IF v_batch_id IS NOT NULL THEN
      RETURN v_batch_id;
    END IF;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_amount := (v_item->>'amount')::numeric;
    v_total := v_total + COALESCE(v_amount, 0);
  END LOOP;

  IF v_total <= 0 THEN
    RAISE EXCEPTION 'Lote sem valores válidos';
  END IF;

  INSERT INTO public.financial_settlement_batches (
    establishment_id,
    direction,
    total_amount,
    effective_date,
    payment_method,
    reference,
    notes,
    idempotency_key,
    created_by
  ) VALUES (
    p_establishment_id,
    'receipt',
    ROUND(v_total, 2),
    COALESCE(p_effective_date, CURRENT_DATE),
    p_payment_method,
    p_reference,
    p_notes,
    NULLIF(trim(p_idempotency_key), ''),
    auth.uid()
  )
  RETURNING id INTO v_batch_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_ar_id := (v_item->>'accounts_receivable_id')::uuid;
    v_amount := (v_item->>'amount')::numeric;
    PERFORM public.register_receivable_settlement(
      v_ar_id,
      v_amount,
      COALESCE(p_effective_date, CURRENT_DATE),
      p_payment_method,
      p_reference,
      NULL,
      p_notes,
      v_batch_id,
      p_bank_account_id
    );
  END LOOP;

  RETURN v_batch_id;
END;
$$;

-- payable settlement + bank (saídas em conta compartilhada)
CREATE OR REPLACE FUNCTION public.register_payable_settlement(
  p_payable_id UUID,
  p_amount NUMERIC,
  p_effective_date DATE DEFAULT CURRENT_DATE,
  p_payment_method TEXT DEFAULT NULL,
  p_reference TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL,
  p_notes TEXT DEFAULT NULL,
  p_batch_id UUID DEFAULT NULL,
  p_bank_account_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ap public.accounts_payable%ROWTYPE;
  v_existing_id UUID;
  v_settlement_id UUID;
  v_open NUMERIC(12, 2);
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor do pagamento deve ser maior que zero';
  END IF;

  SELECT * INTO v_ap FROM public.accounts_payable WHERE id = p_payable_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta a pagar não encontrada';
  END IF;

  PERFORM public.assert_bank_account_usable(p_bank_account_id, v_ap.establishment_id);

  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT id INTO v_existing_id
    FROM public.financial_title_settlements
    WHERE establishment_id = v_ap.establishment_id
      AND idempotency_key = p_idempotency_key
    LIMIT 1;
    IF v_existing_id IS NOT NULL THEN
      RETURN v_existing_id;
    END IF;
  END IF;

  v_open := GREATEST(0, v_ap.amount - COALESCE(v_ap.paid_amount, 0));
  IF p_amount > v_open + 0.02 THEN
    RAISE EXCEPTION 'Valor excede o saldo em aberto do título';
  END IF;

  INSERT INTO public.financial_title_settlements (
    establishment_id,
    batch_id,
    direction,
    accounts_payable_id,
    amount,
    effective_date,
    payment_method,
    reference,
    notes,
    idempotency_key,
    bank_account_id,
    created_by
  ) VALUES (
    v_ap.establishment_id,
    p_batch_id,
    'disbursement',
    p_payable_id,
    ROUND(p_amount, 2),
    COALESCE(p_effective_date, CURRENT_DATE),
    p_payment_method,
    p_reference,
    p_notes,
    NULLIF(trim(p_idempotency_key), ''),
    p_bank_account_id,
    auth.uid()
  )
  RETURNING id INTO v_settlement_id;

  PERFORM public.recalculate_accounts_payable_paid(p_payable_id);

  PERFORM public.write_financial_audit(
    v_ap.establishment_id,
    'settlement',
    'accounts_payable',
    p_payable_id,
    jsonb_build_object('paid_amount', v_ap.paid_amount, 'bank_account_id', p_bank_account_id),
    (SELECT to_jsonb(ap.*) FROM public.accounts_payable ap WHERE ap.id = p_payable_id),
    format('Pagamento de %s (settlement %s)', p_amount, v_settlement_id)
  );

  RETURN v_settlement_id;
END;
$$;

-- Listagem para recebimento / UI
CREATE OR REPLACE FUNCTION public.list_bank_accounts_for_establishment(p_establishment_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company_id UUID;
  v_result JSONB;
BEGIN
  IF NOT public.user_can_access_establishment(auth.uid(), p_establishment_id) THEN
    RAISE EXCEPTION 'Sem permissão';
  END IF;

  SELECT company_id INTO v_company_id FROM public.establishments WHERE id = p_establishment_id;

  SELECT COALESCE(jsonb_agg(row_to_json(t)::jsonb ORDER BY t.is_default DESC, t.bank_name), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      ba.id,
      ba.establishment_id AS home_establishment_id,
      ba.company_id,
      ba.bank_name,
      ba.bank_code,
      ba.agency_number,
      ba.account_number,
      ba.account_digit,
      ba.account_type,
      ba.holder_name,
      ba.is_active,
      ba.is_default,
      ba.sharing_scope,
      ba.opening_balance,
      (ba.sharing_scope <> 'exclusive') AS is_shared,
      ba.establishment_id = p_establishment_id AS is_home
    FROM public.bank_accounts ba
    WHERE ba.is_active = true
      AND ba.company_id = v_company_id
      AND (
        ba.sharing_scope = 'company'
        OR (ba.sharing_scope = 'exclusive' AND ba.establishment_id = p_establishment_id)
        OR (
          ba.sharing_scope = 'selected'
          AND EXISTS (
            SELECT 1 FROM public.bank_account_establishment_access a
            WHERE a.bank_account_id = ba.id
              AND a.establishment_id = p_establishment_id
              AND a.revoked_at IS NULL
          )
        )
      )
  ) t;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_bank_account_statement(
  p_bank_account_id UUID,
  p_start_date DATE DEFAULT NULL,
  p_end_date DATE DEFAULT NULL,
  p_origin_establishment_id UUID DEFAULT NULL,
  p_reconciliation_status TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ba public.bank_accounts%ROWTYPE;
  v_opening NUMERIC(14, 2);
  v_in NUMERIC(14, 2) := 0;
  v_out NUMERIC(14, 2) := 0;
  v_rows JSONB;
  v_start DATE := COALESCE(p_start_date, '1970-01-01'::date);
  v_end DATE := COALESCE(p_end_date, CURRENT_DATE);
BEGIN
  SELECT * INTO v_ba FROM public.bank_accounts WHERE id = p_bank_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta bancária não encontrada';
  END IF;

  IF NOT (
    public.user_can_access_establishment(auth.uid(), v_ba.establishment_id)
    OR EXISTS (
      SELECT 1 FROM public.bank_account_establishment_access a
      WHERE a.bank_account_id = p_bank_account_id
        AND a.revoked_at IS NULL
        AND public.user_can_access_establishment(auth.uid(), a.establishment_id)
    )
    OR (
      v_ba.sharing_scope = 'company'
      AND EXISTS (
        SELECT 1 FROM public.establishments e
        WHERE e.company_id = v_ba.company_id
          AND public.user_can_access_establishment(auth.uid(), e.id)
      )
    )
  ) THEN
    RAISE EXCEPTION 'Sem permissão para visualizar esta conta';
  END IF;

  v_opening := COALESCE(v_ba.opening_balance, 0);

  SELECT COALESCE(SUM(m.amount), 0) INTO v_in
  FROM public.bank_account_movements m
  WHERE m.bank_account_id = p_bank_account_id
    AND m.direction = 'inflow'
    AND m.effective_date BETWEEN v_start AND v_end
    AND (p_origin_establishment_id IS NULL OR m.establishment_id = p_origin_establishment_id);

  SELECT COALESCE(SUM(m.amount), 0) INTO v_out
  FROM public.bank_account_movements m
  WHERE m.bank_account_id = p_bank_account_id
    AND m.direction = 'outflow'
    AND m.effective_date BETWEEN v_start AND v_end
    AND (p_origin_establishment_id IS NULL OR m.establishment_id = p_origin_establishment_id);

  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.effective_date DESC, x.created_at DESC), '[]'::jsonb)
  INTO v_rows
  FROM (
    SELECT
      m.id,
      m.effective_date,
      m.direction,
      m.amount,
      m.payment_method,
      m.reference,
      m.description,
      m.establishment_id,
      e.name AS establishment_name,
      m.reservation_id,
      m.accounts_receivable_id,
      m.accounts_payable_id,
      m.financial_settlement_id,
      r.reservation_code
    FROM public.bank_account_movements m
    JOIN public.establishments e ON e.id = m.establishment_id
    LEFT JOIN public.reservations r ON r.id = m.reservation_id
    WHERE m.bank_account_id = p_bank_account_id
      AND m.effective_date BETWEEN v_start AND v_end
      AND (p_origin_establishment_id IS NULL OR m.establishment_id = p_origin_establishment_id)
    ORDER BY m.effective_date DESC, m.created_at DESC
    LIMIT 500
  ) x;

  RETURN jsonb_build_object(
    'bank_account_id', p_bank_account_id,
    'start_date', v_start,
    'end_date', v_end,
    'opening_balance', v_opening,
    'total_inflows', ROUND(v_in, 2),
    'total_outflows', ROUND(v_out, 2),
    'current_balance', ROUND(v_opening + v_in - v_out, 2),
    'movements', v_rows
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.save_bank_account_sharing(
  p_bank_account_id UUID,
  p_sharing_scope TEXT,
  p_establishment_ids UUID[] DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ba public.bank_accounts%ROWTYPE;
  v_old JSONB;
  v_new JSONB;
  v_est UUID;
  v_company UUID;
BEGIN
  SELECT * INTO v_ba FROM public.bank_accounts WHERE id = p_bank_account_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta não encontrada';
  END IF;

  IF NOT public.user_can_access_establishment(auth.uid(), v_ba.establishment_id) THEN
    RAISE EXCEPTION 'Sem permissão para alterar esta conta';
  END IF;

  IF p_sharing_scope NOT IN ('exclusive', 'selected', 'company') THEN
    RAISE EXCEPTION 'Escopo inválido';
  END IF;

  v_company := COALESCE(v_ba.company_id, (SELECT company_id FROM public.establishments WHERE id = v_ba.establishment_id));

  v_old := jsonb_build_object(
    'sharing_scope', v_ba.sharing_scope,
    'establishment_ids', (
      SELECT COALESCE(jsonb_agg(a.establishment_id), '[]'::jsonb)
      FROM public.bank_account_establishment_access a
      WHERE a.bank_account_id = p_bank_account_id AND a.revoked_at IS NULL
    )
  );

  UPDATE public.bank_accounts
  SET sharing_scope = p_sharing_scope, updated_at = NOW()
  WHERE id = p_bank_account_id;

  UPDATE public.bank_account_establishment_access
  SET revoked_at = NOW(), revoked_by = auth.uid()
  WHERE bank_account_id = p_bank_account_id AND revoked_at IS NULL;

  IF p_sharing_scope = 'exclusive' THEN
    INSERT INTO public.bank_account_establishment_access (
      bank_account_id, establishment_id, company_id, granted_by
    ) VALUES (p_bank_account_id, v_ba.establishment_id, v_company, auth.uid())
    ON CONFLICT (bank_account_id, establishment_id) DO UPDATE
      SET revoked_at = NULL, revoked_by = NULL, granted_at = NOW(), granted_by = auth.uid();
  ELSIF p_sharing_scope = 'selected' THEN
    IF p_establishment_ids IS NULL OR array_length(p_establishment_ids, 1) IS NULL THEN
      RAISE EXCEPTION 'Selecione ao menos um estabelecimento';
    END IF;
    FOREACH v_est IN ARRAY p_establishment_ids
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM public.establishments e WHERE e.id = v_est AND e.company_id = v_company
      ) THEN
        RAISE EXCEPTION 'Estabelecimento % não pertence à mesma empresa', v_est;
      END IF;
      INSERT INTO public.bank_account_establishment_access (
        bank_account_id, establishment_id, company_id, granted_by
      ) VALUES (p_bank_account_id, v_est, v_company, auth.uid())
      ON CONFLICT (bank_account_id, establishment_id) DO UPDATE
        SET revoked_at = NULL, revoked_by = NULL, granted_at = NOW(), granted_by = auth.uid();
    END LOOP;
  END IF;
  -- company: sem linhas obrigatórias; listagem usa company_id

  v_new := jsonb_build_object(
    'sharing_scope', p_sharing_scope,
    'establishment_ids', COALESCE(to_jsonb(p_establishment_ids), '[]'::jsonb)
  );

  INSERT INTO public.bank_account_config_audit (
    bank_account_id, company_id, action_type, old_values, new_values, user_id
  ) VALUES (
    p_bank_account_id, v_company, 'update_sharing', v_old, v_new, auth.uid()
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.list_bank_accounts_for_establishment(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_bank_account_statement(UUID, DATE, DATE, UUID, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_bank_account_sharing(UUID, TEXT, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.establishment_can_use_bank_account(UUID, UUID) TO authenticated;