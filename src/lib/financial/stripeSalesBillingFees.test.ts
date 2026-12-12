import { describe, expect, it } from "vitest";
import {
  allocateStripeFeesToPmsPayments,
  extractStripePaymentIntentId,
  isStripePmsPayment,
  resolvePaymentProcessingFee,
} from "@/lib/financial/stripeSalesBillingFees";

describe("stripeSalesBillingFees", () => {
  it("detecta pagamento Stripe por notas ou portador", () => {
    expect(isStripePmsPayment({ notes: "[STRIPE] Payment Intent: pi_abc" })).toBe(true);
    expect(isStripePmsPayment({ payment_carriers: { code: "STRIPE" } })).toBe(true);
    expect(isStripePmsPayment({ payment_carriers: { code: "CIELO" } })).toBe(false);
  });

  it("extrai payment intent das notas", () => {
    expect(
      extractStripePaymentIntentId("[STRIPE] Payment Intent: pi_3QxYz\n[COMPONENT:all]"),
    ).toBe("pi_3QxYz");
    expect(extractStripePaymentIntentId("manual")).toBeNull();
  });

  it("usa taxa Stripe real em vez de portador manual", () => {
    const feeMap = new Map([["pay-1", 4.2]]);
    const stripePayment = {
      id: "pay-1",
      notes: "[STRIPE] Payment Intent: pi_x",
      payment_method: "credit_card",
      installments: 3,
      payment_types: { card_fee: 10, installments_2_6_fee: 10, installments_7_12_fee: 10 },
      payment_carriers: { code: "STRIPE" },
      amount: 100,
    };
    expect(resolvePaymentProcessingFee(stripePayment, 100, feeMap)).toBe(4.2);

    const manual = {
      id: "pay-2",
      payment_method: "credit_card",
      installments: 3,
      payment_types: { card_fee: 2, installments_2_6_fee: 3.5, installments_7_12_fee: 5 },
      amount: 100,
    };
    expect(resolvePaymentProcessingFee(manual, 100, feeMap)).toBe(3.5);
  });

  it("rateia taxa da reserva quando intent não tem linha de extrato", () => {
    const allocated = allocateStripeFeesToPmsPayments(
      [
        { id: "a", net: 60, intentId: "pi_known" },
        { id: "b", net: 40, intentId: null },
      ],
      new Map([["pi_known", 2]]),
      5,
    );
    expect(allocated.get("a")).toBe(2);
    expect(allocated.get("b")).toBeCloseTo(3, 2);
  });
});