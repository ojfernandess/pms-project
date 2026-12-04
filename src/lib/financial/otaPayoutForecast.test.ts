import { describe, expect, it } from "vitest";
import { DEFAULT_HOTEL_OTA_FINANCIAL } from "@/lib/financial/otaFinancialConfig";
import { computeOtaExpectedReceiptDate, resolveReservationOtaPartner } from "@/lib/financial/otaPayoutForecast";

const settings = { ...DEFAULT_HOTEL_OTA_FINANCIAL, bookingComPayoutDay: 1 };

describe("computeOtaExpectedReceiptDate", () => {
  it("Booking: repasse no mês seguinte ao check-out", () => {
    const d = computeOtaExpectedReceiptDate({
      partner: "Booking.com",
      createdAtDate: "2025-10-15",
      checkinDate: "2026-01-10",
      checkoutDate: "2026-01-20",
      settings,
    });
    expect(d).toBe("2026-02-01");
  });

  it("Airbnb: dia seguinte ao check-in", () => {
    const d = computeOtaExpectedReceiptDate({
      partner: "Airbnb",
      createdAtDate: "2025-10-01",
      checkinDate: "2026-01-15",
      checkoutDate: "2026-01-18",
      settings,
    });
    expect(d).toBe("2026-01-16");
  });

  it("Expedia bank transfer: após check-out + dias", () => {
    const d = computeOtaExpectedReceiptDate({
      partner: "Expedia",
      createdAtDate: "2025-10-01",
      checkinDate: "2026-01-10",
      checkoutDate: "2026-01-12",
      settings,
    });
    expect(d).toBe("2026-01-19");
  });

  it("Expedia hotel collect: sem previsão de repasse OTA", () => {
    const d = computeOtaExpectedReceiptDate(
      {
        partner: "Expedia",
        createdAtDate: "2025-10-01",
        checkinDate: "2026-01-10",
        checkoutDate: "2026-01-12",
        settings,
      },
      { rule: "expedia_hotel_collect" },
    );
    expect(d).toBeNull();
  });
});

describe("resolveReservationOtaPartner", () => {
  it("prioriza ota_source_channel_name", () => {
    expect(resolveReservationOtaPartner("Airbnb", "Booking.com", "direct")).toBe("Airbnb");
  });
});