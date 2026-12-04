/** Configuração financeira OTA por estabelecimento (hotel_settings). */

export const OTA_FINANCIAL_PARTNERS = ["Booking.com", "Airbnb", "Expedia", "Direct", "Outros"] as const;
export type OtaFinancialPartner = (typeof OTA_FINANCIAL_PARTNERS)[number];

export type ExpediaPayoutRule =
  | "expedia_evc_checkin"
  | "expedia_evc_checkout"
  | "expedia_bank_transfer"
  | "expedia_hotel_collect";

export type OtaPayoutRuleKey =
  | "booking_monthly"
  | "airbnb_day_after_checkin"
  | ExpediaPayoutRule;

export type OtaPartnerPayoutRule = {
  rule?: OtaPayoutRuleKey | string;
  /** Dias úteis/corridos após check-out (Expedia transferência). */
  transferDays?: number;
};

export type OtaCommissionSettings = {
  enabled?: boolean;
  byPartner?: Record<string, number>;
};

export type HotelOtaFinancialSettings = {
  bookingComPayoutDay: number;
  otaPayoutRules: Record<string, OtaPartnerPayoutRule>;
  otaPartnerPaymentCarriers: Record<string, string>;
  otaCommissionSettings: OtaCommissionSettings;
  autoPaymentOta: boolean;
  autoPaymentChannelCarrierId: string | null;
  autoPaymentCarrierId: string | null;
};

export const DEFAULT_HOTEL_OTA_FINANCIAL: HotelOtaFinancialSettings = {
  bookingComPayoutDay: 1,
  otaPayoutRules: {
    "Booking.com": { rule: "booking_monthly" },
    Airbnb: { rule: "airbnb_day_after_checkin" },
    Expedia: { rule: "expedia_bank_transfer", transferDays: 7 },
  },
  otaPartnerPaymentCarriers: {},
  otaCommissionSettings: { enabled: false, byPartner: {} },
  autoPaymentOta: false,
  autoPaymentChannelCarrierId: null,
  autoPaymentCarrierId: null,
};

export function normalizeOtaPartnerKey(raw: string | null | undefined): OtaFinancialPartner | null {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return null;
  if (s.includes("booking")) return "Booking.com";
  if (s.includes("airbnb")) return "Airbnb";
  if (s.includes("expedia")) return "Expedia";
  if (s === "direct" || s === "direto" || s.includes("balcão") || s.includes("balcao")) return "Direct";
  return "Outros";
}

export function parseHotelOtaFinancialSettings(row: Record<string, unknown> | null | undefined): HotelOtaFinancialSettings {
  if (!row) return { ...DEFAULT_HOTEL_OTA_FINANCIAL };
  const payoutRaw = row.ota_payout_rules;
  const carriersRaw = row.ota_partner_payment_carriers;
  const commissionRaw = row.ota_commission_settings;
  const payoutRules =
    payoutRaw && typeof payoutRaw === "object" && !Array.isArray(payoutRaw)
      ? (payoutRaw as Record<string, OtaPartnerPayoutRule>)
      : {};
  const partnerCarriers =
    carriersRaw && typeof carriersRaw === "object" && !Array.isArray(carriersRaw)
      ? Object.fromEntries(
          Object.entries(carriersRaw as Record<string, unknown>).map(([k, v]) => [k, String(v || "").trim()]).filter(([, v]) => v),
        )
      : {};
  const commissionObj =
    commissionRaw && typeof commissionRaw === "object" && !Array.isArray(commissionRaw)
      ? (commissionRaw as OtaCommissionSettings)
      : { enabled: false, byPartner: {} };
  const day = Number(row.booking_com_payout_day);
  return {
    bookingComPayoutDay: Number.isFinite(day) && day >= 1 && day <= 28 ? Math.floor(day) : 1,
    otaPayoutRules: { ...DEFAULT_HOTEL_OTA_FINANCIAL.otaPayoutRules, ...payoutRules },
    otaPartnerPaymentCarriers: partnerCarriers,
    otaCommissionSettings: {
      enabled: commissionObj.enabled === true,
      byPartner: { ...(commissionObj.byPartner || {}) },
    },
    autoPaymentOta: row.auto_payment_ota === true,
    autoPaymentChannelCarrierId: row.auto_payment_channel_carrier_id
      ? String(row.auto_payment_channel_carrier_id)
      : null,
    autoPaymentCarrierId: row.auto_payment_carrier_id ? String(row.auto_payment_carrier_id) : null,
  };
}

export function resolveOtaCommissionPct(
  partner: OtaFinancialPartner | null,
  settings: HotelOtaFinancialSettings,
  fallbackPct: number,
): number {
  if (!settings.otaCommissionSettings.enabled || !partner) return fallbackPct;
  const configured = settings.otaCommissionSettings.byPartner?.[partner];
  if (configured != null && Number.isFinite(Number(configured))) return Number(configured);
  return fallbackPct;
}

export function resolveOtaPartnerCarrierId(
  partner: OtaFinancialPartner | null,
  settings: HotelOtaFinancialSettings,
): string | null {
  if (!partner) return settings.autoPaymentChannelCarrierId || settings.autoPaymentCarrierId;
  const mapped = settings.otaPartnerPaymentCarriers[partner];
  if (mapped) return mapped;
  return settings.autoPaymentChannelCarrierId || settings.autoPaymentCarrierId;
}

export function resolveOtaPartnerPayoutRule(
  partner: OtaFinancialPartner | null,
  settings: HotelOtaFinancialSettings,
): OtaPartnerPayoutRule {
  if (!partner) return {};
  return settings.otaPayoutRules[partner] || DEFAULT_HOTEL_OTA_FINANCIAL.otaPayoutRules[partner] || {};
}