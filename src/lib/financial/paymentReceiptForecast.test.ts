import { describe, expect, it } from "vitest";
import {
  buildInstallmentSalesDisplay,
  computeDirectCounterReceiptDates,
  parseInstallmentDatesFromNotes,
} from "@/lib/financial/paymentReceiptForecast";

describe("paymentReceiptForecast", () => {
  it("extrai datas das notas do pagamento", () => {
    expect(
      parseInstallmentDatesFromNotes(
        "x | Parcelas: 3x | Datas das parcelas: 10/01/2026, 10/02/2026, 10/03/2026 | taxa",
      ),
    ).toEqual(["10/01/2026", "10/02/2026", "10/03/2026"]);
  });

  it("previsão balcão PIX usa payment_days", () => {
    const dates = computeDirectCounterReceiptDates([
      {
        payment_date: "2026-01-10T12:00:00",
        payment_method: "pix",
        installments: 1,
        payment_types: { payment_method: "pix", payment_days: 2 },
      },
    ]);
    expect(dates).toEqual(["2026-01-12"]);
  });

  it("parcelas no faturamento só com flag no tipo", () => {
    const hidden = buildInstallmentSalesDisplay([
      {
        payment_date: "2026-01-10",
        installments: 3,
        notes: "Datas das parcelas: 10/01/2026, 10/02/2026, 10/03/2026",
        payment_types: {
          payment_method: "credit_card",
          show_installment_schedule_in_sales: false,
        },
      },
    ]);
    expect(hidden).toBeNull();

    const shown = buildInstallmentSalesDisplay(
      [
        {
          payment_date: "2026-01-10",
          installments: 3,
          notes: "Datas das parcelas: 10/01/2026, 10/02/2026, 10/03/2026",
          payment_types: {
            payment_method: "credit_card",
            show_installment_schedule_in_sales: true,
          },
        },
      ],
      new Date("2026-01-15"),
    );
    expect(shown?.installmentsLabel).toBe("3x");
    expect(shown?.upcomingInstallmentsLabel).toContain("02/2026");
  });
});