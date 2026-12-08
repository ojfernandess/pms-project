/** Termos comerciais padronizados (crm_companies.commercial_terms) — Reserva Faturada fase 1 */

export const PAYMENT_TERM_PRESETS = [
  { id: "cash", label: "À vista", days: 0 },
  { id: "net_7", label: "7 dias", days: 7 },
  { id: "net_15", label: "15 dias", days: 15 },
  { id: "net_30", label: "30 dias", days: 30 },
  { id: "net_45", label: "45 dias", days: 45 },
  { id: "net_60", label: "60 dias", days: 60 },
  { id: "custom", label: "Prazo personalizado", days: null as number | null },
] as const;

export type PaymentTermPresetId = (typeof PAYMENT_TERM_PRESETS)[number]["id"];

export type CrmCompanyCommercialTerms = {
  payment_term_preset?: PaymentTermPresetId | string;
  payment_term_days?: number;
  credit_limit?: number;
  billing_email?: string;
  financial_contact_name?: string;
  state_registration?: string;
  city?: string;
  state?: string;
  postal_code?: string;
  country?: string;
};

export function parseCommercialTerms(raw: unknown): CrmCompanyCommercialTerms {
  if (!raw || typeof raw !== "object") return {};
  const o = raw as Record<string, unknown>;
  const credit = o.credit_limit;
  const days = o.payment_term_days;
  return {
    payment_term_preset:
      typeof o.payment_term_preset === "string" ? o.payment_term_preset : undefined,
    payment_term_days:
      typeof days === "number" ? days : typeof days === "string" ? Number(days) || undefined : undefined,
    credit_limit:
      typeof credit === "number" ? credit : typeof credit === "string" ? Number(credit) || undefined : undefined,
    billing_email: typeof o.billing_email === "string" ? o.billing_email : undefined,
    financial_contact_name:
      typeof o.financial_contact_name === "string" ? o.financial_contact_name : undefined,
    state_registration: typeof o.state_registration === "string" ? o.state_registration : undefined,
    city: typeof o.city === "string" ? o.city : undefined,
    state: typeof o.state === "string" ? o.state : undefined,
    postal_code: typeof o.postal_code === "string" ? o.postal_code : undefined,
    country: typeof o.country === "string" ? o.country : undefined,
  };
}

export function resolvePaymentTermDays(terms: CrmCompanyCommercialTerms): number {
  const preset = PAYMENT_TERM_PRESETS.find((p) => p.id === terms.payment_term_preset);
  if (preset && preset.id !== "custom" && preset.days != null) return preset.days;
  if (typeof terms.payment_term_days === "number" && terms.payment_term_days >= 0) {
    return Math.floor(terms.payment_term_days);
  }
  return 30;
}

export function buildCommercialTermsPayload(input: {
  paymentTermPreset: PaymentTermPresetId | string;
  paymentTermDaysCustom?: number;
  creditLimit?: number;
  billingEmail?: string;
  financialContactName?: string;
  stateRegistration?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}): CrmCompanyCommercialTerms {
  const preset = PAYMENT_TERM_PRESETS.find((p) => p.id === input.paymentTermPreset);
  const days =
    input.paymentTermPreset === "custom"
      ? Math.max(0, Math.floor(Number(input.paymentTermDaysCustom) || 0))
      : preset?.days ?? 30;

  return {
    payment_term_preset: input.paymentTermPreset,
    payment_term_days: days,
    credit_limit:
      input.creditLimit != null && !Number.isNaN(Number(input.creditLimit))
        ? Math.round(Number(input.creditLimit) * 100) / 100
        : undefined,
    billing_email: input.billingEmail?.trim() || undefined,
    financial_contact_name: input.financialContactName?.trim() || undefined,
    state_registration: input.stateRegistration?.trim() || undefined,
    city: input.city?.trim() || undefined,
    state: input.state?.trim() || undefined,
    postal_code: input.postalCode?.trim() || undefined,
    country: input.country?.trim() || undefined,
  };
}