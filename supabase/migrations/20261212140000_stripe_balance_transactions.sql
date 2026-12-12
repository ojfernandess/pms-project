-- Extrato financeiro Stripe (balance transactions) por estabelecimento

CREATE TABLE IF NOT EXISTS public.stripe_balance_transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  establishment_id UUID NOT NULL REFERENCES public.establishments(id) ON DELETE CASCADE,
  stripe_balance_transaction_id TEXT NOT NULL,
  stripe_source_id TEXT,
  stripe_payout_id TEXT,
  reservation_id UUID REFERENCES public.reservations(id) ON DELETE SET NULL,
  stripe_payment_id UUID REFERENCES public.stripe_payments(id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  amount BIGINT NOT NULL,
  fee BIGINT NOT NULL DEFAULT 0,
  net BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'brl',
  description TEXT,
  stripe_created TIMESTAMPTZ NOT NULL,
  available_on TIMESTAMPTZ,
  metadata JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT stripe_balance_transactions_stripe_id_unique UNIQUE (stripe_balance_transaction_id)
);

CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_establishment
  ON public.stripe_balance_transactions(establishment_id);
CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_created
  ON public.stripe_balance_transactions(stripe_created);
CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_reservation
  ON public.stripe_balance_transactions(reservation_id);
CREATE INDEX IF NOT EXISTS idx_stripe_balance_tx_type
  ON public.stripe_balance_transactions(type);

ALTER TABLE public.stripe_balance_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can read stripe balance transactions" ON public.stripe_balance_transactions;
CREATE POLICY "Users can read stripe balance transactions"
  ON public.stripe_balance_transactions FOR SELECT
  TO authenticated
  USING (
    establishment_id IN (
      SELECT establishment_id FROM public.employees
      WHERE user_id = auth.uid()
    )
  );

DROP TRIGGER IF EXISTS update_stripe_balance_transactions_updated_at ON public.stripe_balance_transactions;
CREATE TRIGGER update_stripe_balance_transactions_updated_at
  BEFORE UPDATE ON public.stripe_balance_transactions
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

COMMENT ON TABLE public.stripe_balance_transactions IS 'Movimentos de saldo sincronizados da API Stripe (bruto, taxa, líquido)';