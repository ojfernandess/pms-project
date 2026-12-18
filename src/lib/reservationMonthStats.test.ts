import { describe, expect, it } from "vitest";
import { computeReservationMonthStats } from "@/lib/reservationMonthStats";

describe("computeReservationMonthStats", () => {
  it("counts confirmed unpaid and check-in today for current month", () => {
    const ref = new Date(2026, 11, 18);
    const stats = computeReservationMonthStats(
      [
        {
          checkin_date: "2026-12-18",
          checkout_date: "2026-12-20",
          status: "confirmed",
          paid_amount: 100,
          total_amount: 100,
          reservation_service_fees: [],
        },
        {
          checkin_date: "2026-12-25",
          checkout_date: "2026-12-27",
          status: "confirmed",
          paid_amount: 0,
          total_amount: 200,
          reservation_service_fees: [],
        },
      ],
      ref,
    );
    expect(stats.confirmed).toBe(1);
    expect(stats.unpaid).toBe(1);
    expect(stats.checkinsToday).toBe(2);
  });
});