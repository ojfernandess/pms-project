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

  it("places establishment parking after hotel categories and before buildings", () => {
    const rows = buildReservationMapVirtualRows(
      [
        {
          id: "lodging-est",
          building_id: null,
          category_kind: "lodging",
          rooms: [{ id: "r0" }],
        },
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
      new Set(["lodging-est", "lodging-b1", "park-est"]),
      new Set(["b1"]),
    );
    const estParkingHeaderIdx = rows.findIndex((r) => r.key === "parking-section-est");
    const buildingHeaderIdx = rows.findIndex((r) => r.kind === "building_header");
    const estLodgingIdx = rows.findIndex((r) => r.kind === "category" && r.categoryId === "lodging-est");
    expect(estLodgingIdx).toBeGreaterThanOrEqual(0);
    expect(estParkingHeaderIdx).toBeGreaterThan(estLodgingIdx);
    expect(buildingHeaderIdx).toBeGreaterThan(estParkingHeaderIdx);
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