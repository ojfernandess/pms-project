import { describe, expect, it } from "vitest";
import {
  companyBillingStatusLabel,
  computeReservationBillingSplit,
  defaultAllocationForFees,
  parseReservationBillingDetails,
} from "@/lib/billing/reservationBilling";

describe("reservationBilling", () => {
  it("split invoiced com consumo no hóspede", () => {
    const fees = [{ key: "fee-1", label: "Consumo", amount: 200 }];
    const allocation = { base: "company" as const, "fee-1": "guest" as const };
    const summary = computeReservationBillingSplit({
      billingMode: "invoiced",
      allocation,
      baseAmount: 1500,
      fees,
      paidAmount: 0,
    });
    expect(summary.companyAmount).toBe(1500);
    expect(summary.guestAmount).toBe(200);
    expect(summary.companyBalance).toBe(1500);
    expect(summary.guestBalance).toBe(200);
  });

  it("parse billing_details com transferência", () => {
    const parsed = parseReservationBillingDetails({
      company_billing_status: "invoiced",
      company_receivable_id: "11111111-1111-1111-1111-111111111111",
      company_portion: 1650,
    });
    expect(parsed.company_billing_status).toBe("invoiced");
    expect(companyBillingStatusLabel(parsed.company_billing_status)).toContain("Faturado");
  });

  it("default allocation em invoiced marca empresa", () => {
    const alloc = defaultAllocationForFees(
      100,
      [{ key: "fee-a", label: "Taxa", amount: 50 }],
      "invoiced",
    );
    expect(alloc.base).toBe("company");
    expect(alloc["fee-a"]).toBe("company");
  });
});