-- Lançamentos de estorno na lista de pagamentos (compatível com netPaymentsTotal / notas [REFUND:...])
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS is_refund boolean NOT NULL DEFAULT false;

UPDATE public.payments
SET is_refund = true
WHERE is_refund = false
  AND (
    notes ~* '^\[REFUND'
    OR amount < 0
  );