-- Reserva Faturada — Fase 2: modalidade de faturamento na reserva + split hóspede/empresa

ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS billing_mode TEXT NOT NULL DEFAULT 'prepaid';

ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS crm_company_id UUID REFERENCES public.crm_companies(id) ON DELETE SET NULL;

ALTER TABLE public.reservations
  ADD COLUMN IF NOT EXISTS billing_details JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reservations_billing_mode_check') THEN
    ALTER TABLE public.reservations
      ADD CONSTRAINT reservations_billing_mode_check
      CHECK (billing_mode IN ('prepaid', 'invoiced', 'mixed'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_reservations_crm_company_id
  ON public.reservations(crm_company_id)
  WHERE crm_company_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reservations_billing_mode
  ON public.reservations(establishment_id, billing_mode);

COMMENT ON COLUMN public.reservations.billing_mode IS 'prepaid | invoiced | mixed — Reserva Faturada';
COMMENT ON COLUMN public.reservations.crm_company_id IS 'Empresa CRM responsável pelo faturamento';
COMMENT ON COLUMN public.reservations.billing_details IS 'allocation (base/fee-* → guest|company), due_date, purchase_order, cost_center, billing_notes, payment_term_days';