ALTER TABLE public.payment_types
  ADD COLUMN IF NOT EXISTS show_installment_schedule_in_sales BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN public.payment_types.show_installment_schedule_in_sales IS
  'Exibir parcelamento e datas no Faturamento de vendas (somente cartão de crédito).';