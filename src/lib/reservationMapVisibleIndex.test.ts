import { describe, expect, it } from "vitest";
import { buildReservationPositionMaps } from "@/lib/reservationMapVisibleIndex";

describe("reservationMapVisibleIndex", () => {
  it("precomputes visible reservations per room", () => {
    const compute = (r: unknown) => {
      const id = (r as { id: string }).id;
      return { startIndex: 0, duration: 1, isVisible: id === "a" };
    };
    const { visibleByRoom } = buildReservationPositionMaps(
      { room1: [{ id: "a" }, { id: "b" }] },
      compute,
    );
    expect(visibleByRoom.room1).toHaveLength(1);
    expect((visibleByRoom.room1[0] as { id: string }).id).toBe("a");
  });
});