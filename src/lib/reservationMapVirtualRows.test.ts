import { describe, expect, it } from "vitest";
import { buildReservationMapVirtualRows } from "@/lib/reservationMapVirtualRows";

describe("reservationMapVirtualRows", () => {
  it("flattens categories and rooms when expanded", () => {
    const expandedCategories = new Set(["c1"]);
    const expandedBuildings = new Set<string>();
    const rows = buildReservationMapVirtualRows(
      [
        {
          id: "c1",
          building_id: null,
          category_kind: "lodging",
          rooms: [{ id: "r1" }, { id: "r2" }],
        },
      ],
      expandedCategories,
      expandedBuildings,
    );
    expect(rows.map((r) => r.kind)).toEqual(["category", "room", "room"]);
  });

  it("omits rooms when category is collapsed", () => {
    const rows = buildReservationMapVirtualRows(
      [{ id: "c1", building_id: null, rooms: [{ id: "r1" }] }],
      new Set(),
      new Set(),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe("category");
  });
});