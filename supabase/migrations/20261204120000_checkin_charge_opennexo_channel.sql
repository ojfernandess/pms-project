-- Canal OpenNexo (Agents Labs) em Mensagens & Cobranças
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

COMMENT ON COLUMN public.checkin_charge_config.channel IS
  'Provedor de envio: whatsapp_cloud, chatwoot, evolution_api, webhook, opennexo';