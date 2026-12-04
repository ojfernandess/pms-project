-- Previsão OTA, portadores por parceiro e comissões (hotel_settings)
-- Origem: supabase/migrations/20261204180000_hotel_settings_ota_financial_config.sql
-- Aplicar: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/scripts/migration/hotel_settings_ota_financial_config.sql

ALTER TABLE public.hotel_settings
  ADD COLUMN IF NOT EXISTS booking_com_payout_day INTEGER DEFAULT 1;

ALTER TABLE public.hotel_settings
  ADD COLUMN IF NOT EXISTS ota_payout_rules JSONB DEFAULT '{}'::jsonb;

ALTER TABLE public.hotel_settings
  ADD COLUMN IF NOT EXISTS ota_partner_payment_carriers JSONB DEFAULT '{}'::jsonb;

ALTER TABLE public.hotel_settings
  ADD COLUMN IF NOT EXISTS ota_commission_settings JSONB DEFAULT '{"enabled":false,"byPartner":{}}'::jsonb;

COMMENT ON COLUMN public.hotel_settings.booking_com_payout_day IS
  'Dia do mês (1-28) do repasse Booking.com no mês seguinte ao check-out';

COMMENT ON COLUMN public.hotel_settings.ota_payout_rules IS
  'Regras de previsão de recebimento por parceiro OTA (Booking, Airbnb, Expedia, …)';

COMMENT ON COLUMN public.hotel_settings.ota_partner_payment_carriers IS
  'Mapa parceiro OTA -> payment_carriers.id para pagamento automático';

COMMENT ON COLUMN public.hotel_settings.ota_commission_settings IS
  'Comissões OTA por parceiro quando enabled=true (substitui % do CM no financeiro)';