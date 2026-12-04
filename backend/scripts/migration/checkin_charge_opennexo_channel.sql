-- Canal opennexo em checkin_charge_config (aplicar manualmente se migration Supabase ainda não rodou)
ALTER TABLE public.checkin_charge_config
  DROP CONSTRAINT IF EXISTS checkin_charge_config_channel_check;

ALTER TABLE public.checkin_charge_config
  ADD CONSTRAINT checkin_charge_config_channel_check
  CHECK (channel IN (
    'whatsapp_cloud',
    'chatwoot',
    'evolution_api',
    'webhook',
    'opennexo'
  ));