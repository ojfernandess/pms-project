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

  it("places establishment parking after building lodging categories", () => {
    const rows = buildReservationMapVirtualRows(
      [
        {
          id: "park-est",
          building_id: null,
          category_kind: "parking",
          rooms: [{ id: "p1" }],
        },
        {
          id: "lodging-b1",
          building_id: "b1",
          category_kind: "lodging",
          buildings: { id: "b1", name: "Torre" },
          rooms: [{ id: "r1" }],
        },
      ],
      new Set(["lodging-b1", "park-est"]),
      new Set(["b1"]),
    );
    const kinds = rows.map((r) => r.kind);
    const lodgingIdx = kinds.indexOf("category");
    const estParkingHeaderIdx = kinds.findIndex(
      (k, i) => k === "parking_header" && rows[i].key === "parking-section-est",
    );
    expect(lodgingIdx).toBeGreaterThanOrEqual(0);
    expect(estParkingHeaderIdx).toBeGreaterThan(lodgingIdx);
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