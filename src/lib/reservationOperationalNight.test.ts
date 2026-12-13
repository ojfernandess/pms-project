import { describe, expect, it } from "vitest";
import {
  reservationCoversOperationalNight,
  reservationOccupiesOperationalNight,
} from "@/lib/reservationOperationalNight";

describe("reservationOperationalNight", () => {
  it("ocupa a noite do check-in e não o dia do check-out", () => {
    const res = { checkin_date: "2026-03-10", checkout_date: "2026-03-12", status: "confirmed" };
    expect(reservationCoversOperationalNight(res, "2026-03-10")).toBe(true);
    expect(reservationCoversOperationalNight(res, "2026-03-11")).toBe(true);
    expect(reservationCoversOperationalNight(res, "2026-03-12")).toBe(false);
  });

  it("aceita status checked_in e checked_out do banco", () => {
    const res = { checkin_date: "2026-03-10", checkout_date: "2026-03-12", status: "checked_in" };
    expect(reservationOccupiesOperationalNight(res, "2026-03-11")).toBe(true);
    const checkedOut = { ...res, status: "checked_out" };
    expect(reservationOccupiesOperationalNight(checkedOut, "2026-03-11")).toBe(false);
  });
});