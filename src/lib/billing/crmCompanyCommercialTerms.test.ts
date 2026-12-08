import { describe, expect, it } from "vitest";
import { buildCommercialTermsPayload, resolvePaymentTermDays } from "@/lib/billing/crmCompanyCommercialTerms";

describe("crmCompanyCommercialTerms", () => {
  it("resolve dias a partir do preset net_30", () => {
    expect(resolvePaymentTermDays({ payment_term_preset: "net_30" })).toBe(30);
    expect(resolvePaymentTermDays({ payment_term_preset: "cash" })).toBe(0);
  });

  it("usa dias customizados quando preset é custom", () => {
    expect(
      resolvePaymentTermDays({
        payment_term_preset: "custom",
        payment_term_days: 21,
      }),
    ).toBe(21);
  });

  it("monta payload com limite de crédito", () => {
    const terms = buildCommercialTermsPayload({
      paymentTermPreset: "net_15",
      creditLimit: 10000.5,
      billingEmail: "financeiro@empresa.com",
    });
    expect(terms.payment_term_days).toBe(15);
    expect(terms.credit_limit).toBe(10000.5);
    expect(terms.billing_email).toBe("financeiro@empresa.com");
  });
});