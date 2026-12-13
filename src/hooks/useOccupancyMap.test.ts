import { describe, expect, it } from "vitest";
import { reservationCoversOperationalNight } from "@/lib/reservationOperationalNight";

describe("reservationCoversOperationalNight", () => {
  it("ocupa a noite do check-in e não o dia do check-out", () => {
    const res = { checkin_date: "2026-03-10", checkout_date: "2026-03-12" };
    expect(reservationCoversOperationalNight(res, "2026-03-10")).toBe(true);
    expect(reservationCoversOperationalNight(res, "2026-03-11")).toBe(true);
    expect(reservationCoversOperationalNight(res, "2026-03-12")).toBe(false);
  });
});