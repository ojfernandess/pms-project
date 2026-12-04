/** Resolver portador OTA por parceiro (espelho simplificado do frontend). */

export function normalizeOtaPartnerKey(raw: string | null | undefined): string | null {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s.includes("booking")) return "Booking.com";
  if (s.includes("airbnb")) return "Airbnb";
  if (s.includes("expedia")) return "Expedia";
  if (s === "direct" || s === "direto") return "Direct";
  return "Outros";
}

export function resolveOtaPartnerCarrierId(
  partner: string | null,
  settings: {
    ota_partner_payment_carriers?: unknown;
    auto_payment_channel_carrier_id?: string | null;
    auto_payment_carrier_id?: string | null;
  },
): string | null {
  const map =
    settings.ota_partner_payment_carriers && typeof settings.ota_partner_payment_carriers === "object"
      ? (settings.ota_partner_payment_carriers as Record<string, string>)
      : {};
  if (partner && map[partner]) return map[partner];
  return settings.auto_payment_channel_carrier_id || settings.auto_payment_carrier_id || null;
}